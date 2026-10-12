"""Puente de terminal que corre en el HOST (tu Mac), no en Docker.

Abre un pty con Copilot CLI / Claude CLI / shell en la carpeta del repo de una épica
y lo expone por WebSocket para xterm.js. Solo escucha en 127.0.0.1 y solo abre
carpetas de repos registrados en el workspace.

Uso: ./host/run.sh
"""
import asyncio
import fcntl
import json
import os
import pty
import re
import shutil
import signal
import struct
import sys
import termios
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import httpx
import uvicorn
from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect

ROOT = Path(__file__).resolve().parent.parent
API = os.environ.get("WORKSPACE_API", "http://127.0.0.1:8000")
PORT = int(os.environ.get("BRIDGE_PORT", "8765"))
ALLOWED_ORIGINS = {
    o.strip() for o in os.environ.get(
        "BRIDGE_ORIGINS", "http://localhost:8000,http://127.0.0.1:8000,http://localhost:5173"
    ).split(",")
}
CLIS = {"copilot": "copilot", "claude": "claude", "shell": os.environ.get("SHELL", "/bin/zsh")}

app = FastAPI(title="Agentic Workspace terminal bridge")


def load_mounts() -> List[Tuple[str, str]]:
    """Pares (ruta en el contenedor, ruta en el host) leídos de docker-compose.yml."""
    mounts = []
    text = (ROOT / "docker-compose.yml").read_text()
    for line in text.splitlines():
        m = re.match(r"\s*-\s*(\S+):(/repos\S*?)(?::\w+)?\s*$", line)
        if m and not line.lstrip().startswith("#"):
            mounts.append((m.group(2).rstrip("/"), os.path.expanduser(m.group(1))))
    return sorted(mounts, key=lambda p: -len(p[0]))


def to_host_path(container_path: str) -> Optional[str]:
    for cpath, hpath in load_mounts():
        if container_path == cpath or container_path.startswith(cpath + "/"):
            return hpath + container_path[len(cpath):]
    return None


def bootstrap_prompt(epic_id: int, title: str) -> str:
    return (
        f"Eres el ingeniero de la épica #{epic_id} «{title}» del Agentic Workspace. "
        f"Lee primero tu contexto con: curl -s {API}/api/epics/{epic_id}/context  "
        f"y el tablero con: curl -s {API}/api/epics/{epic_id}/board. "
        f"La API completa está en {API}/openapi.json. "
        "Trabaja las tareas listas (ready) una a una: planifica, mueve la tarea a IN_PROGRESS vía API, "
        "implementa, verifica y muévela a IN_REVIEW. Nunca la marques DONE: eso lo aprueba el humano."
    )


async def reap(pid: int):
    """Termina el proceso hijo sin bloquear el event loop: SIGHUP, luego SIGKILL si no sale."""
    for sig, wait in ((signal.SIGHUP, 3), (signal.SIGKILL, 2)):
        try:
            os.kill(pid, sig)
        except ProcessLookupError:
            return
        for _ in range(wait * 10):
            try:
                done, _status = os.waitpid(pid, os.WNOHANG)
            except ChildProcessError:
                return
            if done:
                return
            await asyncio.sleep(0.1)


@app.get("/health")
def health():
    return {"ok": True, "clis": {k: shutil.which(v) is not None for k, v in CLIS.items()}}


@app.websocket("/ws/terminal")
async def terminal(ws: WebSocket, epic: int = Query(...), cli: str = Query("copilot"),
                   cols: int = 100, rows: int = 30):
    origin = ws.headers.get("origin")
    if origin and origin not in ALLOWED_ORIGINS:
        await ws.close(code=1008)
        return
    await ws.accept()

    async def fail(msg: str):
        await ws.send_text(f"\r\n\x1b[31m{msg}\x1b[0m\r\n")
        await ws.close()

    if cli not in CLIS:
        return await fail(f"CLI desconocido: {cli}")
    binary = shutil.which(CLIS[cli])
    if not binary:
        return await fail(f"No encuentro '{CLIS[cli]}' en el PATH de tu Mac.")

    try:
        async with httpx.AsyncClient(timeout=5) as client:
            r = await client.get(f"{API}/api/epics/{epic}")
            r.raise_for_status()
            data = r.json()
    except Exception as e:
        return await fail(f"No puedo leer la épica {epic} en {API}: {e}")

    host_paths = [to_host_path(r["path"]) for r in data["repos"]]
    missing = [r["name"] for r, p in zip(data["repos"], host_paths) if not p or not os.path.isdir(p)]
    if missing:
        return await fail(f"Repos sin montaje en docker-compose.yml o inexistentes en el host: {', '.join(missing)}")

    cwd, extra = host_paths[0], host_paths[1:]
    argv = [binary]
    if cli in ("copilot", "claude"):
        for p in extra:
            argv += ["--add-dir", p]
        prompt = bootstrap_prompt(epic, data["title"])
        argv += ["-i", prompt] if cli == "copilot" else [prompt]

    pid, fd = pty.fork()
    if pid == 0:
        os.closerange(3, 1024)
        os.chdir(cwd)
        env = dict(os.environ, TERM="xterm-256color", WORKSPACE_API=API, WORKSPACE_EPIC_ID=str(epic))
        os.execve(binary, argv, env)

    def resize(c: int, r: int):
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))

    resize(cols, rows)
    loop = asyncio.get_running_loop()
    queue: "asyncio.Queue[bytes]" = asyncio.Queue()

    def on_readable():
        try:
            chunk = os.read(fd, 65536)
        except OSError:
            chunk = b""
        queue.put_nowait(chunk)
        if not chunk:
            loop.remove_reader(fd)

    loop.add_reader(fd, on_readable)

    async def pump_out():
        decoder = __import__("codecs").getincrementaldecoder("utf-8")(errors="replace")
        while True:
            chunk = await queue.get()
            if not chunk:
                break
            await ws.send_text(decoder.decode(chunk))
        await ws.send_text("\r\n\x1b[90m[sesión terminada]\x1b[0m\r\n")
        await ws.close()

    out_task = asyncio.create_task(pump_out())
    try:
        while True:
            msg = json.loads(await ws.receive_text())
            if msg.get("type") == "input":
                os.write(fd, msg["data"].encode())
            elif msg.get("type") == "resize":
                resize(int(msg["cols"]), int(msg["rows"]))
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        out_task.cancel()
        try:
            loop.remove_reader(fd)
        except Exception:
            pass
        try:
            os.close(fd)
        except OSError:
            pass
        asyncio.create_task(reap(pid))


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="info")

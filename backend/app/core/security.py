"""Guards for a local-only API: only answer to our own hostnames and our own web pages.

The API can run shell commands (repo verify_command) and edit repos, so a hostile web page must not be able
to reach it through the user's browser (DNS rebinding or cross-site requests).
"""
from urllib.parse import urlparse

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send


def _host_name(host_header: str) -> str:
    host = host_header.strip().lower()
    if host.startswith("["):  # [::1]:8000
        return host.split("]")[0] + "]"
    return host.split(":")[0]


class LocalOnlyMiddleware:
    def __init__(self, app: ASGIApp, allowed_hosts: str):
        self.app = app
        self.allowed = {h.strip().lower() for h in allowed_hosts.split(",") if h.strip()}

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        headers = {k.decode().lower(): v.decode() for k, v in scope["headers"]}
        origin = headers.get("origin")
        origin_host = (urlparse(origin).hostname or "") if origin else None
        if origin_host is not None and origin_host != "" and f"[{origin_host}]" in self.allowed:
            origin_host = f"[{origin_host}]"
        bad_host = _host_name(headers.get("host", "")) not in self.allowed
        bad_origin = origin is not None and origin_host not in self.allowed
        if bad_host or bad_origin:
            if scope["type"] == "websocket":
                return await send({"type": "websocket.close", "code": 1008})
            reason = "Host no permitido" if bad_host else "Origen no permitido"
            return await JSONResponse({"detail": reason}, status_code=403)(scope, receive, send)
        await self.app(scope, receive, send)

"""In-process event bus used to push changes to the UI via Server-Sent Events."""
import asyncio
import json
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple


class EventBus:
    def __init__(self) -> None:
        self._subs: List[Tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = []

    def publish(self, type_: str, project_id: Optional[int], data: Dict[str, Any]) -> None:
        """Thread-safe: callable from sync endpoints running in the threadpool."""
        event = {"type": type_, "project_id": project_id, "data": data}
        for loop, queue in list(self._subs):
            loop.call_soon_threadsafe(queue.put_nowait, event)

    async def subscribe(self, project_id: Optional[int] = None) -> AsyncIterator[str]:
        queue: asyncio.Queue = asyncio.Queue()
        sub = (asyncio.get_running_loop(), queue)
        self._subs.append(sub)
        try:
            yield ": connected\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15)
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
                    continue
                if project_id is not None and event["project_id"] not in (None, project_id):
                    continue
                yield "event: {}\ndata: {}\n\n".format(event["type"], json.dumps(event, default=str))
        finally:
            self._subs.remove(sub)


bus = EventBus()

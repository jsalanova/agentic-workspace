"""Temporary aliases for URLs from before Epic -> Task: `/api/epics/...` answers as `/api/tasks/...`.

Old `/api/tasks/{id}` (now `/api/subtasks/{id}`) cannot be aliased: the path is ambiguous with the new tasks."""
import re

from starlette.types import ASGIApp, Receive, Scope, Send

_OLD = re.compile(r"^/api/(epics|projects/\d+/epics)(?=/|$)")


class LegacyEpicAlias:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] in ("http", "websocket") and _OLD.match(scope["path"]):
            new = _OLD.sub(lambda m: "/api/" + m.group(1).replace("epics", "tasks"), scope["path"])
            scope = {**scope, "path": new, "raw_path": new.encode()}
        await self.app(scope, receive, send)

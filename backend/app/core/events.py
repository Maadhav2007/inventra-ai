import json
from collections import defaultdict
from typing import Dict, Set

from fastapi import WebSocket


class ConnectionManager:
    """
    Organisation-isolated WebSocket hub.
    Every connection is strictly pinned to the verified organization_id from its JWT.
    Events broadcast for Org A are NEVER delivered to Org B clients.
    """

    def __init__(self) -> None:
        self._org_connections: Dict[int, Set[WebSocket]] = defaultdict(set)

    async def connect(self, websocket: WebSocket, organization_id: int) -> None:
        await websocket.accept()
        self._org_connections[organization_id].add(websocket)

    def disconnect(self, websocket: WebSocket, organization_id: int) -> None:
        conns = self._org_connections.get(organization_id)
        if conns:
            conns.discard(websocket)
            if not conns:
                self._org_connections.pop(organization_id, None)

    async def broadcast_org(
        self, organization_id: int, event_type: str, payload: dict | None = None
    ) -> None:
        conns = self._org_connections.get(organization_id)
        if not conns:
            return
        message = json.dumps({"event": event_type, "data": payload or {}})
        dead: list[WebSocket] = []
        for ws in list(conns):
            try:
                await ws.send_text(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws, organization_id)


ws_manager = ConnectionManager()

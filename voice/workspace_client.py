"""Tom workspace backend connector.

Sends recognized voice text to the existing TOM Workspace Intelligence
Backend (POST /chat) and returns the response. Preserves conversationId
across turns. Handles connection failures and timeouts gracefully.

Security: All tool execution goes through the backend's Action Gateway.
The connector itself performs no execution, no file access, and no
privileged operations. It uses surface='desktop-voice' which the backend
already treats as a conversational-only surface with briefReply truncation
and no direct filesystem access from the model.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Optional


@dataclass
class WorkspaceResponse:
    """Structured response from the workspace backend."""

    success: bool
    text: str
    provider: str
    model: Optional[str] = None
    conversation_id: Optional[str] = None
    task_id: Optional[str] = None
    task_state: Optional[str] = None
    error: Optional[str] = None


class WorkspaceClient:
    """Minimal client for the TOM Workspace Intelligence Backend /chat endpoint.

    Connects to the existing local backend at http://localhost:3001 by default
    (overridable via TOM_WORKSPACE_URL environment variable or constructor arg).

    All tool execution, approval enforcement, and path validation happen inside
    the backend's Action Gateway — the connector performs none of these itself.
    """

    def __init__(
        self,
        base_url: Optional[str] = None,
        timeout: float = 10.0,
    ):
        self.base_url = (base_url or os.getenv("TOM_WORKSPACE_URL", "http://localhost:3001")).rstrip("/")
        self.timeout = timeout
        self._conversation_id: Optional[str] = None
        self._task_id: Optional[str] = None

    @property
    def conversation_id(self) -> Optional[str]:
        return self._conversation_id

    @property
    def task_id(self) -> Optional[str]:
        return self._task_id

    def reset(self) -> None:
        """Clear conversation and task state (starts a fresh conversation)."""
        self._conversation_id = None
        self._task_id = None

    def ask(self, message: str) -> WorkspaceResponse:
        """Send a message to the workspace backend and return the response.

        Preserves conversationId and taskId across turns. On failure, returns
        a WorkspaceResponse with success=False and an error message — never raises.
        """
        if not message or not message.strip():
            return WorkspaceResponse(
                success=False,
                text="",
                provider="",
                error="Empty message",
            )

        payload: dict = {
            "message": message.strip(),
            "surface": "desktop-voice",
        }
        if self._conversation_id:
            payload["conversationId"] = self._conversation_id
        if self._task_id:
            payload["taskId"] = self._task_id

        body = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/chat",
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )

        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read()
                data = json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            try:
                body_bytes = exc.read()
                data = json.loads(body_bytes) if body_bytes else {}
            except Exception:
                data = {}
            return WorkspaceResponse(
                success=False,
                text=data.get("error", f"Workspace server returned HTTP {exc.code}"),
                provider="",
                error=f"HTTP {exc.code}",
            )
        except (urllib.error.URLError, OSError) as exc:
            return WorkspaceResponse(
                success=False,
                text="Workspace server is unavailable.",
                provider="",
                error=str(exc),
            )
        except Exception as exc:
            return WorkspaceResponse(
                success=False,
                text="Workspace server returned an invalid response.",
                provider="",
                error=str(exc),
            )

        # Update conversation/task state from response
        conv = data.get("conversation")
        if conv and isinstance(conv, dict) and conv.get("id"):
            self._conversation_id = conv["id"]
        task = data.get("task")
        if task and isinstance(task, dict) and task.get("taskId"):
            self._task_id = task["taskId"]

        return WorkspaceResponse(
            success=data.get("success", True),
            text=data.get("reply", ""),
            provider=data.get("provider", ""),
            model=data.get("model"),
            conversation_id=self._conversation_id,
            task_id=self._task_id,
            task_state=(task.get("state") if isinstance(task, dict) else None),
            error=data.get("error"),
        )
"""Gui danh gia 👍/👎 cua nguoi dung cho AI Assistant len Langfuse Score."""

from __future__ import annotations

import logging
import os
from typing import Literal

import langfuse

logger = logging.getLogger("query-api.assistant.feedback")


def _langfuse_configured() -> bool:
    return bool(
        os.environ.get("LANGFUSE_PUBLIC_KEY", "").strip()
        and os.environ.get("LANGFUSE_SECRET_KEY", "").strip()
    )


def submit_feedback(
    *,
    session_id: str,
    cluster_id: str,
    episode_id: str | None,
    message_index: int,
    rating: Literal["up", "down"],
    username: str,
    comment: str | None = None,
) -> dict:
    """Ghi nhan feedback 👍/👎 va gui score idempotent ve Langfuse neu da cau hinh."""
    value = 1.0 if rating == "up" else 0.0
    score_id = f"feedback:{session_id}:{message_index}:{username}"

    if not _langfuse_configured():
        return {"recorded": True, "langfuse_sent": False, "rating": rating}

    clean_comment = (comment.strip() or None) if comment else None
    try:
        langfuse.get_client().create_score(
            name="assistant_feedback",
            value=value,
            session_id=session_id,
            score_id=score_id,
            data_type="NUMERIC",
            comment=clean_comment,
            metadata={
                "cluster_id": cluster_id,
                "episode_id": episode_id,
                "message_index": message_index,
                "username": username,
            },
        )
        return {"recorded": True, "langfuse_sent": True, "rating": rating}
    except Exception as exc:  # noqa: BLE001 - khong lam hong UI khi Langfuse gian doan
        logger.warning("Khong gui duoc feedback len Langfuse (%s): %s", score_id, type(exc).__name__)
        return {"recorded": True, "langfuse_sent": False, "rating": rating}

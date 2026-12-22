"""Endpoint AI Assistant - dieu tra & de xuat cach sua cho 1 cum, giong vai
tro cua Elastic Observability AI Assistant nhung thu gon cho du an nay (xem
README.md muc "AI Assistant"). JWT admin duoc gan cho ca router khi include
trong main.py, vi day la du lieu log/stack trace noi bo va goi API OpenAI co phi.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ingestion.src.storage import StorageError

from ..auth import current_profile
from ..incident_evidence import collect_episode_samples
from . import config
from .episode_context import EpisodeContext
from .feedback import submit_feedback
from .rate_limit import default_rate_limiter
from .service import astream_chat_turn, last_call_status, run_chat_turn, stream_chat_turn

logger = logging.getLogger("query-api.assistant")

router = APIRouter(prefix="/assistant", tags=["assistant"])
# Router rieng KHONG gan require_admin (xem main.py): chi chua /assistant/health
# de trang "Trang thai he thong" doc duoc bang fetch thuong, giong cac
# /health khac. Khong dat endpoint co du lieu log/hoi thoai vao day.
public_router = APIRouter(prefix="/assistant", tags=["assistant"])


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)


class FeedbackRequest(BaseModel):
    message_index: int = Field(ge=0)
    rating: Literal["up", "down"]
    comment: str | None = Field(default=None, max_length=500)


def _require_cluster_store(request: Request):
    cluster_store = request.app.state.cluster_store
    if cluster_store is None:
        raise HTTPException(
            status_code=503,
            detail="cluster store chua san sang (can STORAGE_BACKEND=opensearch va OpenSearch dang chay)",
        )
    return cluster_store


def _conversation_repository(request: Request):
    resolve = getattr(request.app.state, "assistant_conversation_resolver", None)
    return resolve() if resolve else request.app.state.assistant_conversations


def _require_conversation_repository(request: Request):
    repository = _conversation_repository(request)
    if repository is None:
        raise HTTPException(status_code=503, detail="assistant storage chua san sang")
    return repository


def _get_cluster_or_404(cluster_store, cluster_id: str) -> dict:
    cluster = cluster_store.get_cluster(cluster_id)
    if cluster is None:
        raise HTTPException(status_code=404, detail="cluster not found")
    return cluster


@public_router.get("/health")
def assistant_health(request: Request):
    """Tinh trang AI Assistant cho trang "Trang thai he thong".

    LUON tra HTTP 200 (khong 503 nhu /health cua service): day khong phai
    healthcheck cua container, ma la 1 dong thong tin tren UI - tra 503 se
    khien UI chi hien "HTTP 503" thay vi ly do that trong `status`.

    KHONG goi Azure OpenAI o day (poll 15s/lan se ton phi) - chi doc cau hinh
    + ket qua lan goi that gan nhat (xem service.last_call_status).
    """
    if _conversation_repository(request) is None:
        return {"status": "kho hội thoại chưa sẵn sàng", "service": "ai-assistant"}

    try:
        config.require_azure_openai_api_key()
    except ValueError as exc:
        return {"status": "chưa cấu hình", "service": "ai-assistant", "detail": str(exc)}

    last = last_call_status()
    if last["ok"] is False:
        return {"status": f"lỗi gọi gần nhất: {last['error']}", "service": "ai-assistant",
                "last_call_at": last["at"]}
    return {"status": "ok", "service": "ai-assistant",
            "model": config.AZURE_OPENAI_DEPLOYMENT, "last_call_at": last["at"]}


def _require_incident_repository(request):
    repository = getattr(request.app.state, "incident_repository", None)
    if repository is None:
        raise HTTPException(status_code=503, detail="incident storage unavailable")
    return repository


def _require_episode(repository, cluster, episode_id):
    selection = repository.find_episode(cluster, episode_id)
    if selection is None:
        raise HTTPException(status_code=404, detail="incident episode not found")
    return selection


def _conversation_payload(cluster_id, messages, episode_id=None):
    response = {"cluster_id": cluster_id, "messages": messages}
    if episode_id is not None:
        response["episode_id"] = episode_id
    return response


@router.get("/clusters/{cluster_id}/conversation")
def get_conversation(cluster_id: str, request: Request, episode_id: str | None = Query(None, min_length=1, max_length=128)):
    """Hoi thoai dieu tra hien co cho 1 cum, hoac messages rong neu chua ai hoi AI lan nao."""
    cluster_store = _require_cluster_store(request)
    cluster = _get_cluster_or_404(cluster_store, cluster_id)
    if episode_id is not None:
        _require_episode(_require_incident_repository(request), cluster, episode_id)

    repository = _require_conversation_repository(request)
    conversation = repository.get(cluster_id, episode_id=episode_id)
    return _conversation_payload(cluster_id, conversation["messages"] if conversation else [], episode_id)


def _sse(payload: dict) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _save_turn(repository, cluster_id, episode_id, messages, author):
    # Snapshot only this turn's user message. Do not pass profile fields to the model.
    attributed = [{**msg, "author": author} if msg["role"] == "user" else msg for msg in messages]
    saved = repository.append_turn(cluster_id, attributed, episode_id=episode_id)
    return _conversation_payload(cluster_id, saved["messages"], episode_id)


def _sse_events(repository, cluster_id: str, turn: dict, episode_id: str | None, author: dict):
    """Day tung event cua 1 luot chat ra SSE: `delta` (doan chu model vua sinh),
    `tool` (ten tool AI dang tra cuu), roi `conversation` - TOAN BO hoi thoai da
    luu, dung shape voi response JSON de client dung chung mot cho xu ly.

    Loi o day KHONG the tra HTTP 502 duoc nua (header 200 da gui roi) nen bao
    bang event `error`; ca loi StorageError luc luu cung vay.
    """
    try:
        for event in stream_chat_turn(**turn):
            if "messages" not in event:
                yield _sse(event)
                continue
            yield _sse({"conversation": _save_turn(repository, cluster_id, episode_id, event["messages"], author)})
    except Exception as exc:  # noqa: BLE001 - giong nhanh JSON: khong lam sap service
        logger.exception("Assistant chat (stream) that bai cho cum %s", cluster_id)
        yield _sse({"error": f"AI Assistant loi: {type(exc).__name__}"})


async def _sse_events_async(
    request: Request, repository, cluster_id: str, turn: dict,
    episode_id: str | None, author: dict, user_key: str,
):
    """Stream SSE bat dong bo: huy luot goi LLM that va khong luu khi client ngat."""
    try:
        async for event in astream_chat_turn(**turn, is_disconnected=request.is_disconnected):
            if "messages" not in event:
                yield _sse(event)
                continue
            if await request.is_disconnected():
                return
            saved = await asyncio.to_thread(
                _save_turn, repository, cluster_id, episode_id, event["messages"], author,
            )
            yield _sse({"conversation": saved})
    except asyncio.CancelledError:
        logger.info("Assistant stream da huy cho cum %s (user=%s)", cluster_id, user_key)
        raise
    except Exception as exc:  # noqa: BLE001 - giong nhanh JSON: khong lam sap service
        logger.exception("Assistant chat (stream) that bai cho cum %s", cluster_id)
        yield _sse({"error": f"AI Assistant loi: {type(exc).__name__}"})
    finally:
        default_rate_limiter.release(user_key)


@router.post("/clusters/{cluster_id}/conversation/messages")
async def post_message(
    cluster_id: str, payload: ChatRequest, request: Request,
    author: dict = Depends(current_profile),
    episode_id: str | None = Query(None, min_length=1, max_length=128),
):
    """Gui 1 tin nhan, AI co the tu goi tool de dieu tra truoc khi tra loi.
    Tra ve TOAN BO hoi thoai (da luu) sau luot nay, khong chi tin nhan moi.

    Client gui `Accept: text/event-stream` thi nhan cung noi dung do duoi dang
    SSE, day dan tung doan chu (thay chu dau sau 1-2s thay vi doi het luot
    1-2 phut). Khong gui header do thi tra JSON y nhu truoc - CUNG mot
    endpoint, khong co endpoint moi.
    """
    cluster_store = _require_cluster_store(request)
    cluster = _get_cluster_or_404(cluster_store, cluster_id)
    if episode_id is not None:
        incidents = _require_incident_repository(request)
        episode, is_current = _require_episode(incidents, cluster, episode_id)
        if not is_current or episode["status"] not in {"open", "acknowledged"}:
            raise HTTPException(status_code=409, detail="incident episode is no longer open for chat")

    try:
        config.require_azure_openai_api_key()
    except ValueError:
        raise HTTPException(
            status_code=503,
            detail="AI Assistant chua duoc cau hinh (thieu AZURE_OPENAI_API_KEY/AZURE_OPENAI_ENDPOINT)",
        ) from None

    user_key = author.get("username") or "anonymous"
    allowed, retry_after, reason = default_rate_limiter.acquire(user_key)
    if not allowed:
        detail = (
            "Đang có quá nhiều yêu cầu AI Assistant chạy đồng thời. Vui lòng đợi vài giây."
            if reason == "concurrent"
            else "Bạn gửi câu hỏi quá nhanh. Vui lòng đợi một lát rồi thử lại."
        )
        raise HTTPException(
            status_code=429,
            detail=detail,
            headers={"Retry-After": str(retry_after or 2)},
        )

    store = request.app.state.store
    try:
        repository = _require_conversation_repository(request)
        if episode_id is None:
            logs = store.get_logs((cluster.get("log_ids") or [])[:5])
            context = None
        else:
            start, end = incidents.evidence_bounds(episode)
            samples = collect_episode_samples(cluster_store, store, cluster_id, start, end)
            context = EpisodeContext(episode_id, start, end, samples)
            logs = samples.logs
            cluster = {"cluster_id": cluster_id, "signature": episode.get("signature")}

        existing = repository.get(cluster_id, episode_id=episode_id)
        history = existing["messages"] if existing else []

        turn = dict(cluster=cluster, logs=logs, history=history, user_message=payload.message,
                    store=store, cluster_store=cluster_store, cluster_id=cluster_id, episode_context=context)
    except Exception:
        default_rate_limiter.release(user_key)
        raise

    if "text/event-stream" in request.headers.get("accept", ""):
        return StreamingResponse(
            _sse_events_async(request, repository, cluster_id, turn, episode_id, author, user_key),
            media_type="text/event-stream",
            # Chan buffer cua proxy dung giua (xem deploy/Caddyfile) - buffer lai
            # thi stream ve mot cuc o cuoi, mat dung cai dang can.
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    try:
        new_messages = await asyncio.to_thread(run_chat_turn, **turn)
    except StorageError:
        raise
    except Exception as exc:  # noqa: BLE001 - loi tu OpenAI/Langfuse khong duoc lam sap service
        logger.exception("Assistant chat that bai cho cum %s", cluster_id)
        raise HTTPException(status_code=502, detail=f"AI Assistant loi: {type(exc).__name__}") from None
    finally:
        default_rate_limiter.release(user_key)

    return _save_turn(repository, cluster_id, episode_id, new_messages, author)


@router.post("/clusters/{cluster_id}/feedback")
def post_feedback(
    cluster_id: str,
    payload: FeedbackRequest,
    request: Request,
    author: dict = Depends(current_profile),
    episode_id: str | None = Query(None, min_length=1, max_length=128),
):
    """Ghi nhan danh gia 👍/👎 cho 1 cau tra loi cua AI Assistant (gui Langfuse Score)."""
    cluster_store = _require_cluster_store(request)
    cluster = _get_cluster_or_404(cluster_store, cluster_id)
    if episode_id is not None:
        _require_episode(_require_incident_repository(request), cluster, episode_id)

    repository = _require_conversation_repository(request)
    conversation = repository.get(cluster_id, episode_id=episode_id)
    messages = conversation["messages"] if conversation else []
    if (
        payload.message_index >= len(messages)
        or messages[payload.message_index].get("role") != "assistant"
    ):
        raise HTTPException(
            status_code=400,
            detail="message_index không trỏ tới câu trả lời của AI Assistant",
        )

    session_id = f"episode:{episode_id}" if episode_id is not None else cluster_id
    return submit_feedback(
        session_id=session_id,
        cluster_id=cluster_id,
        episode_id=episode_id,
        message_index=payload.message_index,
        rating=payload.rating,
        username=author.get("username") or "unknown",
        comment=payload.comment,
    )

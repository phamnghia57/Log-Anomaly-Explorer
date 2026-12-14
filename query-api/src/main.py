"""
Query & Incident API - Nghia.

Search log + Incident View (chi tiet cum + lien ket trace/request).
Xem docs/architect/contracts/api-contract.md muc "Query & Incident API".

Dung chung MOT kho du lieu voi Ingestion bang cach import thang
`ingestion.src.storage` (khong goi HTTP sang ingestion) - cung cach
clustering doc log. Vi vay PHAI chay tu THU MUC GOC repo de Python tim
duoc package `ingestion`:

    pip install -r query-api/requirements.txt
    uvicorn query-api.src.main:app --reload --port 8002

Khong co OpenSearch? Dung backend nhe (phai khop voi backend ingestion dang
ghi vao, neu khong se doc mot kho rong khac):

    STORAGE_BACKEND=memory uvicorn query-api.src.main:app --reload --port 8002

Cum bat thuong doc tu clustering.src.storage.OpenSearchStore (Nam) - cung
mot index `clusters` ma worker cua Nam ghi vao.
"""

from __future__ import annotations

import logging
import asyncio
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from prometheus_fastapi_instrumentator import Instrumentator

from ingestion.src import config
from ingestion.src.storage import LogStore, OpenSearchLogStore, StorageError, build_store

from .auth import get_user_repository, require_admin, router as auth_router
from .config import GIT_SHA
from .assistant.retention import start_scheduler as start_assistant_retention
from .assistant.router import public_router as assistant_public_router, router as assistant_router
from .assistant.storage import ConversationRepository
from .telemetry import setup_telemetry
from .users import UserRepository
from .sessions import SessionRepository, active_admin
from .login_limits import LoginLimiter
from .incident_requests import IncidentPatch, ResolveIncident
from .incident_evidence import read_episode_evidence
from .triage import DetectionStatus, IncidentTriageUnavailable, SortDirection, TriageMode, TriageSort, WorkFilter, list_triage
from . import config as query_config
from clustering.src.incidents import IncidentConflict, IncidentRepository

logger = logging.getLogger("query-api")

@asynccontextmanager
async def lifespan(app):
    async def cleanup_auth():
        while True:
            await asyncio.sleep(3600)
            for name in ("session_repository", "login_limiter"):
                repository = getattr(app.state, name, None)
                if repository is not None:
                    try:
                        await asyncio.to_thread(repository.cleanup)
                    except StorageError:
                        logger.warning("Expired records cleanup unavailable for %s", name)
    task = asyncio.create_task(cleanup_auth())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="Log Anomaly Explorer - Query & Incident API", lifespan=lifespan)

# API doc log (GET), login va Assistant JSON (POST) - frontend khac domain backend.
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(query_config.AUTH_ALLOWED_ORIGINS),
    allow_methods=["GET", "POST", "PATCH"],
    allow_headers=["*"],
)

# Pillar thu 3 cua observability (sau Logs o OpenSearch va Traces o Jaeger):
# METRICS. Expose /metrics dang Prometheus voi bo so RED (Rate/Errors/Duration)
# cho tung route: http_requests_total, http_request_duration_seconds.
# Nhan `handler` dung TEMPLATE route ("/clusters/{cluster_id}") chu khong phai
# duong dan that, nen khong no cardinality theo tung cluster_id.
#
# /metrics CO Y KHONG duoc route ra ngoai qua gateway (xem deploy/Caddyfile:
# chi mo /health, /search*, /clusters*, /docs) - so lieu van hanh chi nen doc
# tu trong mang noi bo, khong phoi ra Internet.
Instrumentator().instrument(app).expose(app, include_in_schema=False)

# Trace cho chinh query-api (khong chi demo-app) - xem src/telemetry.py.
setup_telemetry(app)

# Mot ket noi dung chung cho ca process, giong cach ingestion/src/main.py lam.
store: LogStore = build_store()
# Dung lai client hien co; memory backend chi ho tro cac route doc/dev, khong login.
app.state.user_repository = UserRepository(store) if isinstance(store, OpenSearchLogStore) else None
app.state.session_repository = SessionRepository(store) if isinstance(store, OpenSearchLogStore) else None
app.state.login_limiter = LoginLimiter(store) if isinstance(store, OpenSearchLogStore) else None
app.include_router(auth_router)


def _build_cluster_store():
    """ClusterStore cua Nam, hoac None khi chua dung duoc.

    OpenSearchStore yeu cau STORAGE_BACKEND=opensearch (xem
    clustering/src/storage.py), nen o che do dev `STORAGE_BACKEND=memory` no
    se khong tao duoc. Khi do tra None de /health va /search VAN chay binh
    thuong, chi rieng /clusters* bao 503 - thay vi lam sap ca service.
    """
    try:
        from clustering.src.storage import OpenSearchStore

        return OpenSearchStore()
    except Exception as exc:
        logger.warning("Chua doc duoc cum (%s: %s) - /clusters* se tra 503", type(exc).__name__, exc)
        return None


cluster_store = _build_cluster_store()


def _build_conversation_repository():
    """Kho hoi thoai AI Assistant, hoac None khi chua dung duoc (giong
    _build_cluster_store o tren) - /assistant/* se tra 503 thay vi lam sap
    ca service."""
    try:
        from ingestion.src.storage import OpenSearchLogStore

        if not isinstance(store, OpenSearchLogStore):
            raise ValueError("Assistant conversation storage requires STORAGE_BACKEND=opensearch")
        repository = ConversationRepository(store)
        repository.ensure_ready()
        return repository
    except Exception as exc:
        logger.warning("Chua dung duoc kho hoi thoai AI Assistant (%s: %s) - /assistant/* se tra 503",
                       type(exc).__name__, exc)
        return None


# app.state (khong phai bien module) de router trong assistant/ truy cap duoc
# ma khong tao vong import voi main.py.
app.state.store = store
app.state.cluster_store = cluster_store
app.state.incident_repository = IncidentRepository(cluster_store) if cluster_store is not None else None
app.state.assistant_conversations = _build_conversation_repository()

CONVERSATION_RETRY_SECONDS = 30
_conversation_last_attempt = time.monotonic()


def _resolve_conversation_repository():
    """Kho hoi thoai, tu dung lai neu luc khoi dong OpenSearch chua len (khong
    can restart query-api). Thu lai toi da 1 lan / CONVERSATION_RETRY_SECONDS."""
    global _conversation_last_attempt
    if app.state.assistant_conversations is None:
        now = time.monotonic()
        if now - _conversation_last_attempt >= CONVERSATION_RETRY_SECONDS:
            _conversation_last_attempt = now
            repository = _build_conversation_repository()
            if repository is not None:
                app.state.assistant_conversations = repository
                start_assistant_retention(repository)
    return app.state.assistant_conversations


app.state.assistant_conversation_resolver = _resolve_conversation_repository
app.include_router(assistant_router, dependencies=[Depends(require_admin)])
# /assistant/health KHONG gan require_admin: trang "Trang thai he thong" doc
# health cua moi service bang fetch thuong (khong kem token), giong
# /health, /ingestion/health, /demo/health - xem web/src/lib/api.ts.
app.include_router(assistant_public_router)

if app.state.assistant_conversations is not None:
    # Hoi thoai khong co retention nhu `logs` thi se phinh vo han theo so cum
    # da tung duoc hoi. Interval = 0 (env) -> tat, dung cron ben ngoai.
    start_assistant_retention(app.state.assistant_conversations)

# api-contract.md: "from"/"to" mac dinh 24h gan nhat.
DEFAULT_WINDOW_HOURS = 24
# api-contract.md - GET /clusters: "since mac dinh theo retention hien hanh".
# Dung chung RETENTION_DAYS voi ingestion vi do la chinh sach dang ap dung cho
# log lam nen cho cum.
DEFAULT_CLUSTER_WINDOW_DAYS = config.RETENTION_DAYS


@app.exception_handler(StorageError)
async def _storage_error(_, exc: StorageError):
    return JSONResponse(status_code=503, content={"error": "storage_unavailable", "detail": str(exc)})


def _parse_dt(value: str | None, name: str) -> str | None:
    """Chuan hoa ISO 8601 ve UTC. Sai dinh dang -> 400 (khong de lot xuong
    tang storage roi bao loi kho hieu).

    Tu parse thay vi dung lai ham rieng trong ingestion/src/main.py: query-api
    chi nen phu thuoc vao INTERFACE storage da cong bo (LogStore), khong phu
    thuoc chi tiet noi bo tang HTTP cua service khac.
    """
    if value is None:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(status_code=400, detail=f"{name} phai la ISO 8601 date-time") from None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).isoformat()


@app.get("/health")
def health():
    ok = store.ping()
    body = {"status": "ok" if ok else "degraded", "service": "query-api",
            "storage": config.STORAGE_BACKEND, "version": GIT_SHA}
    return JSONResponse(status_code=200 if ok else 503, content=body)


@app.get("/search", dependencies=[Depends(require_admin)])
def search(
    service: str | None = None,
    trace_id: str | None = None,
    level: str | None = Query(default=None, pattern="^(DEBUG|INFO|WARN|ERROR|FATAL)$"),
    q: str | None = None,
    time_from: str | None = Query(default=None, alias="from"),
    time_to: str | None = Query(default=None, alias="to"),
    limit: int = Query(default=config.DEFAULT_SEARCH_LIMIT, ge=1, le=config.MAX_SEARCH_LIMIT),
    offset: int = Query(default=0, ge=0),
):
    """Tim log tho theo field (khong phai semantic/vector search).

    Khong truyen ca `from` lan `to` thi mac dinh lay 24h gan nhat.
    `total` la tong so ban ghi khop, khong bi cat boi `limit` (de UI phan trang).
    """
    start = _parse_dt(time_from, "from")
    end = _parse_dt(time_to, "to")
    if start is None and end is None:
        start = (datetime.now(timezone.utc) - timedelta(hours=DEFAULT_WINDOW_HOURS)).isoformat()

    results, total = store.search_with_total(
        service=service, trace_id=trace_id, level=level, query=q,
        time_from=start, time_to=end, limit=limit, offset=offset,
    )
    return {"total": total, "results": results}



@app.get("/search/aggregations", dependencies=[Depends(require_admin)])
def search_aggregations(
    service: str | None = None,
    trace_id: str | None = None,
    level: str | None = Query(default=None, pattern="^(DEBUG|INFO|WARN|ERROR|FATAL)$"),
    q: str | None = None,
    time_from: str | None = Query(default=None, alias="from"),
    time_to: str | None = Query(default=None, alias="to"),
    interval: str = Query(default="hour", pattern="^(hour|day)$"),
):
    start = _parse_dt(time_from, "from")
    end = _parse_dt(time_to, "to")
    if start is None and end is None:
        start = (datetime.now(timezone.utc) - timedelta(hours=DEFAULT_WINDOW_HOURS)).isoformat()
    return store.aggregate_logs(service=service, trace_id=trace_id, level=level, query=q,
                                time_from=start, time_to=end, interval=interval)

def _require_cluster_store():
    if cluster_store is None:
        raise HTTPException(
            status_code=503,
            detail="cluster store chua san sang (can STORAGE_BACKEND=opensearch va OpenSearch dang chay)",
        )
    return cluster_store


@app.get("/clustering/health")
def clustering_health():
    last_processed_at = None
    reason = "missing"
    try:
        last_processed_at = _require_cluster_store().get_heartbeat()
        if last_processed_at is not None:
            processed_at = datetime.fromisoformat(last_processed_at.replace("Z", "+00:00"))
            age = (datetime.now(timezone.utc) - processed_at).total_seconds()
            reason = "stale" if age > query_config.CLUSTER_HEARTBEAT_STALE_SECONDS else None
    except (StorageError, HTTPException, ValueError, TypeError):
        reason = "storage_unavailable"
    return JSONResponse(
        status_code=503 if reason else 200, headers={"Cache-Control": "no-store"},
        content={"status": "degraded" if reason else "ok", "reason": reason,
                 "last_processed_at": last_processed_at},
    )


@app.get("/clusters", dependencies=[Depends(require_admin)])
def list_clusters(
    status: str | None = None,
    since: str | None = None,
    limit: int = Query(default=config.DEFAULT_SEARCH_LIMIT, ge=1, le=config.MAX_SEARCH_LIMIT),
    offset: int = Query(default=0, ge=0),
):
    """Danh sach cum bat thuong, doc tu ClusterRecord that cua Nam.

    Khong truyen `since` thi mac dinh lay theo retention hien hanh
    (RETENTION_DAYS), dung theo api-contract.md.
    """
    clusters = _require_cluster_store()
    start = _parse_dt(since, "since")
    if start is None:
        start = (datetime.now(timezone.utc) - timedelta(days=DEFAULT_CLUSTER_WINDOW_DAYS)).isoformat()

    try:
        results = clusters.list_clusters(status=status, since=start, limit=limit, offset=offset)
    except ValueError as exc:  # status khong hop le -> loi cua nguoi goi, khong phai 500
        raise HTTPException(status_code=400, detail=str(exc)) from None
    return {"total": len(results), "clusters": results}


@app.get("/clusters/triage/notifications")
def assignment_notifications(
    request: Request,
    admin: dict = Depends(require_admin),
    limit: int = Query(default=8, ge=1, le=25),
    offset: int = Query(default=0, ge=0),
):
    if offset + limit > 10_000:
        raise HTTPException(422, "Assignment page exceeds the search window")
    incidents = getattr(request.app.state, "incident_repository", None)
    if incidents is None:
        raise HTTPException(503, "Incident storage unavailable")
    try:
        page = incidents.pending_assignments(admin["sub"], limit=limit, offset=offset)
    except StorageError:
        raise HTTPException(503, "Incident storage unavailable") from None
    return JSONResponse(content=page, headers={"Cache-Control": "private, no-store"})


@app.get("/clusters/triage/assignees")
def list_assignees(request: Request, admin: dict = Depends(require_admin)):
    try:
        return {"viewer": admin["sub"], "usernames": get_user_repository(request).active_usernames()}
    except StorageError:
        raise HTTPException(503, "Admin directory unavailable") from None


@app.get("/clusters/triage")
def list_cluster_triage(
    request: Request,
    admin: dict = Depends(require_admin),
    mode: TriageMode = "needs_attention",
    work: WorkFilter = "all",
    assignee: str | None = Query(default=None, min_length=1, max_length=512),
    since: str | None = None,
    status: DetectionStatus | None = None,
    service: str | None = Query(default=None, min_length=1),
    sort: TriageSort = "default",
    direction: SortDirection = "desc",
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
):
    if mode != "needs_attention" and (work != "all" or assignee):
        raise HTTPException(422, "Work filters only apply to active incidents")
    clusters = _require_cluster_store()
    start = _parse_dt(since, "since")
    if start is None:
        start = (datetime.now(timezone.utc) - timedelta(days=DEFAULT_CLUSTER_WINDOW_DAYS)).isoformat()
    try:
        return list_triage(clusters, getattr(request.app.state, "incident_repository", None), since=start, mode=mode,
                           status=status, service=service, sort=sort, direction=direction, limit=limit, offset=offset,
                           viewer=admin["sub"], work=work, assignee=assignee)
    except IncidentTriageUnavailable:
        logger.warning("Incident storage unavailable for dashboard triage")
        return JSONResponse(status_code=503, content={"error": "incident_storage_unavailable"})


@app.get("/clusters/{cluster_id}", dependencies=[Depends(require_admin)])
def get_cluster(
    request: Request,
    cluster_id: str,
    logs_limit: int = Query(default=config.DEFAULT_SEARCH_LIMIT, ge=1, le=config.MAX_SEARCH_LIMIT),
    logs_offset: int = Query(default=0, ge=0),
):
    """Incident View: chi tiet cum + log goc da gay ra no.

    `logs` duoc dien bang cach tra `log_ids` cua ClusterRecord ve LogStore -
    moi log kem `log_id` (xem ingestion/src/storage.py::_with_log_id) de doi
    chieu duoc voi `log_ids`.

    `logs` duoc PHAN TRANG (`logs_limit`/`logs_offset`): mot cum co the gom
    hang tram log, tra het trong mot response lam endpoint nay cham nhat toan
    he thong (do duoc: median 530ms, p99 1.7s - xem load-tests/README.md).
    `logs_total` la tong so log_ids cua cum, khong bi cat boi `logs_limit`,
    de UI biet con bao nhieu log chua tai.
    """
    clusters = _require_cluster_store()
    cluster = clusters.get_cluster(cluster_id)
    if not cluster:
        raise HTTPException(status_code=404, detail="cluster not found")

    log_ids = cluster.get("log_ids", [])
    logs = store.get_logs(log_ids[logs_offset:logs_offset + logs_limit])
    incidents = getattr(request.app.state, "incident_repository", None)
    incident = None
    if incidents is not None:
        try:
            incident = incidents.current(cluster)
        except StorageError:
            logger.warning("Incident storage unavailable")
    return {**cluster, "logs": logs, "logs_total": len(log_ids), "incident": incident}


@app.patch("/clusters/{cluster_id}")
def patch_cluster(request: Request, cluster_id: str, change: IncidentPatch,
                  admin: dict = Depends(require_admin)):
    cluster = _require_cluster_store().get_cluster(cluster_id)
    if cluster is None:
        raise HTTPException(404, "cluster not found")
    incidents = getattr(request.app.state, "incident_repository", None)
    if incidents is None:
        raise HTTPException(503, "Incident storage unavailable")
    resolution = None
    if isinstance(change, ResolveIncident):
        resolution = {
            "disposition": change.disposition, "note": change.note,
            "window_from": change.window_from.astimezone(timezone.utc).isoformat(),
            "window_to": change.window_to.astimezone(timezone.utc).isoformat(),
        }
    try:
        target = getattr(change, "assigned_to", None)
        if target is not None:
            users = get_user_repository(request)
            if target == admin["sub"] or not active_admin(users.get(target), target):
                raise HTTPException(422, "Select another active admin")
        return incidents.apply(cluster, change.episode_id, change.action, admin["sub"], resolution,
                               expected_revision=change.expected_revision, assignee=target,
                               reason=getattr(change, "reason", None))
    except IncidentConflict as exc:
        raise HTTPException(409, str(exc)) from None
    except StorageError:
        raise HTTPException(503, "Incident storage unavailable") from None


def _incident_read_context(request, cluster_id):
    clusters = _require_cluster_store()
    cluster = clusters.get_cluster(cluster_id)
    if not cluster:
        raise HTTPException(status_code=404, detail="cluster not found")
    incidents = getattr(request.app.state, "incident_repository", None)
    if incidents is None:
        raise HTTPException(status_code=503, detail="incident storage unavailable")
    return clusters, cluster, incidents


@app.get("/clusters/{cluster_id}/episodes", dependencies=[Depends(require_admin)])
def list_incident_episodes(
    request: Request, cluster_id: str, limit: int = Query(20, ge=1, le=50),
    before: int | None = Query(None, ge=1),
):
    _, cluster, incidents = _incident_read_context(request, cluster_id)
    return incidents.list_episodes(cluster, limit=limit, before=before)


@app.get("/clusters/{cluster_id}/episodes/{episode_id}/evidence", dependencies=[Depends(require_admin)])
def get_incident_evidence(request: Request, cluster_id: str, episode_id: str):
    clusters, cluster, incidents = _incident_read_context(request, cluster_id)
    bounds = incidents.episode_evidence_window(cluster, episode_id)
    if bounds is None:
        raise HTTPException(status_code=404, detail="incident episode not found")
    return read_episode_evidence(clusters, store, cluster_id, *bounds)


@app.get("/clusters/{cluster_id}/history", dependencies=[Depends(require_admin)])
def get_cluster_history(
    cluster_id: str,
    since: str | None = None,
    limit: int = Query(default=100, ge=1, le=1000),
):
    """Xu huong anomaly score theo thoi gian cua MOT cum (bieu do), khac
    GET /clusters/{cluster_id} (chi 1 diem hien tai).

    Doc tu index `cluster-history` qua clusters.list_history() (Nghia chuan
    bi truoc) - xem docs/architect/contracts/cluster-history-schema.json.
    `points` rong la hop le: cum ton tai nhung Nam chua trien khai phan ghi.
    """
    clusters = _require_cluster_store()
    if clusters.get_cluster(cluster_id) is None:
        raise HTTPException(status_code=404, detail="cluster not found")

    start = _parse_dt(since, "since")
    if start is None:
        start = (datetime.now(timezone.utc) - timedelta(days=DEFAULT_CLUSTER_WINDOW_DAYS)).isoformat()

    try:
        points = clusters.list_history(cluster_id, since=start, limit=limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    return {"cluster_id": cluster_id, "points": points}

"""Cau hinh AI Assistant, doc tu bien moi truong, tach khoi cau hinh ingestion
va cau hinh auth (query-api/src/config.py, chua len main - xem auth-deployment).
"""

from __future__ import annotations

import os


def _positive_int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        raise ValueError(f"{name} must be a positive integer") from None
    if value <= 0:
        raise ValueError(f"{name} must be a positive integer")
    return value


def _nonnegative_int(name: str, default: int) -> int:
    """Nhu _positive_int nhung CHO PHEP 0 - dung cho chu ky job nen, 0 = tat
    (chay bang cron ben ngoai), giong RETENTION_INTERVAL_SECONDS cua ingestion."""
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        raise ValueError(f"{name} must be a nonnegative integer") from None
    if value < 0:
        raise ValueError(f"{name} must be a nonnegative integer")
    return value


# Khong co default: nguoi dung tu dien vao .env (xem .env.example), khong
# commit key/endpoint that. Doc lai moi lan goi (khong cache o module-load-
# time) de test monkeypatch bang os.environ duoc thoai mai.
def _azure_openai_api_key() -> str | None:
    return os.environ.get("AZURE_OPENAI_API_KEY")


def azure_openai_endpoint() -> str:
    """Dung Azure OpenAI (khong dung OpenAI truc tiep): VM dang chay o vung
    Azure "East Asia" (Hong Kong) bi OpenAI chan theo IP
    (unsupported_country_region_territory) - xem
    docs/architect/contracts/api-contract.md muc "AI Assistant". Resource
    Azure OpenAI tao o VUNG KHAC (vd. Southeast Asia/East US), khong lien
    quan vung cua VM goi den no."""
    return os.environ.get("AZURE_OPENAI_ENDPOINT", "")


def azure_openai_v1_base_url() -> str:
    """URL goi API theo dung huong dan chinh thuc hien tai cua Azure cho model
    dong reasoning (vd. gpt-5-mini): dung client OpenAI thuong (KHONG phai
    AzureOpenAI) voi base_url tro vao "<endpoint>/openai/v1/", KHONG can
    api-version - xem Microsoft Learn "Azure OpenAI reasoning models". Dung
    api-version co dinh (vd. "2024-10-21", truoc khi GPT-5 ra mat) se khien
    cac tham so moi nhu reasoning_effort bi AM THAM bo qua (khong loi, chi
    khong co tac dung) - day la nguyen nhan reasoning_effort=low truoc do
    khong lam response nhanh hon."""
    return f"{azure_openai_endpoint().rstrip('/')}/openai/v1/"


# Ten DEPLOYMENT (dat luc deploy model tren Azure OpenAI), khong phai ten model
# goc - Azure dung ten deployment lam gia tri "model" khi goi chat completions.
AZURE_OPENAI_DEPLOYMENT = os.environ.get("AZURE_OPENAI_DEPLOYMENT", "gpt-5-mini")
# Gioi han thoi gian cho MOI lan goi Azure OpenAI (giay) - model dong reasoning
# (vd. gpt-5-mini) co the suy luan rat lau, can chan tren de khong treo vo thoi
# han; het han thi loi duoc bat o router.py (502), khong treo request mai mai.
AZURE_OPENAI_TIMEOUT_SECONDS = _positive_int("AZURE_OPENAI_TIMEOUT_SECONDS", 60)
# Muc do "suy nghi" cua model dong reasoning (minimal/low/medium/high - xem
# Azure OpenAI reasoning models doc). Chi can cau tra loi nhanh, chat luong
# trung binh la du (du lieu la log demo tu sinh) - de "low" thay vi mac dinh
# cua Azure (thuong la "medium"/"high") de giam do tre dang ke.
ASSISTANT_REASONING_EFFORT = os.environ.get("ASSISTANT_REASONING_EFFORT", "low")
CONVERSATIONS_INDEX = os.environ.get("ASSISTANT_CONVERSATIONS_INDEX", "assistant-conversations")
# Gioi han so vong AI tu goi tool trong 1 luot chat - bao ve chi phi/do tre va
# tranh vong lap tool-calling khong diem dung. De THAP (khong phai 5): du lieu
# cua du an nay la log TU SINH/MO PHONG trong demo, AI chi can neu nguyen
# nhan co ban tu sample log da co san trong ngu canh, khong can dieu tra
# nhieu vong - giam ca do tre va chi phi (dac biet voi model dong reasoning
# nhu gpt-5-mini).
MAX_TOOL_ROUNDS = _positive_int("ASSISTANT_MAX_TOOL_ROUNDS", 2)
MAX_OUTPUT_TOKENS = _positive_int("ASSISTANT_MAX_OUTPUT_TOKENS", 1200)
# So message CU nhieu nhat duoc gui lai lam ngu canh moi luot hoi. Hoi thoai
# van LUU day du trong OpenSearch - gioi han nay chi ap cho phan gui len model,
# vi moi luot deu gui lai toan bo lich su nen chi phi token tang dan theo do
# dai hoi thoai neu khong chan.
MAX_HISTORY_MESSAGES = _positive_int("ASSISTANT_MAX_HISTORY_MESSAGES", 20)
# Gioi han do dai noi dung tool cu (khong thuoc luot gan nhat) khi gui lai
# len model de giam phinh token tu luot thu 3 tro di.
MAX_OLD_TOOL_CONTENT_CHARS = _positive_int("ASSISTANT_MAX_OLD_TOOL_CONTENT_CHARS", 400)
# Gioi han tan suat chat theo tung user (0 = tat/khong gioi han).
ASSISTANT_RATE_LIMIT_PER_MINUTE = _nonnegative_int("ASSISTANT_RATE_LIMIT_PER_MINUTE", 20)
ASSISTANT_MAX_CONCURRENT_PER_USER = _nonnegative_int("ASSISTANT_MAX_CONCURRENT_PER_USER", 2)
# Retention cho index hoi thoai: khac `logs` (RETENTION_DAYS cua ingestion),
# hoi thoai it va nho hon nhieu nen dung delete_by_query theo `updated_at`,
# khong can tach index theo ngay. Interval = 0 -> tat job nen (dung cron).
CONVERSATIONS_RETENTION_DAYS = _positive_int("ASSISTANT_RETENTION_DAYS", 30)
CONVERSATIONS_RETENTION_INTERVAL_SECONDS = _nonnegative_int(
    "ASSISTANT_RETENTION_INTERVAL_SECONDS", 86_400)
# Chi dung de HIEN THI trong system prompt cho AI biet nguong dang ap dung,
# khong doc truc tiep tu clustering (khac process, khac bien moi truong).
# docker-compose.yml phai truyen ANOMALY_THRESHOLD cho CA `clustering` va
# `query-api`, neu khong AI se noi nguong 2.0 trong khi worker chay nguong khac.
ANOMALY_THRESHOLD_HINT = os.environ.get("ANOMALY_THRESHOLD", "2.0")
JAEGER_QUERY_URL = os.environ.get("JAEGER_QUERY_URL", "").strip().rstrip("/")
JAEGER_TIMEOUT_SECONDS = _positive_int("JAEGER_TIMEOUT_SECONDS", 5)


def require_azure_openai_api_key() -> str:
    """Tu choi assistant neu thieu key/endpoint; KHONG anh huong cac route khac cua query-api."""
    key = _azure_openai_api_key()
    if key is None or not key.strip():
        raise ValueError("AZURE_OPENAI_API_KEY must be set to use the AI Assistant")
    if not azure_openai_endpoint().strip():
        raise ValueError("AZURE_OPENAI_ENDPOINT must be set to use the AI Assistant")
    return key

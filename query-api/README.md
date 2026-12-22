# query-api — Nghĩa (nhóm trưởng)

Search log + Incident View (chi tiết cụm + liên kết trace/request). Cũng là nơi tổng hợp tích hợp chung của cả nhóm.

## Trách nhiệm

- [x] Nối `GET /search` sang `LogStore` thật của Minh (import thẳng `ingestion.src.storage`)
- [x] Nối `GET /clusters`, `GET /clusters/{id}` sang `ClusterRecord` thật của Nam (`clustering.src.storage.OpenSearchStore`)
- [x] Điền đầy đủ `logs` trong response `/clusters/{id}` bằng cách tra `log_ids` → `LogStore` — đây chính là Incident View
- [x] Giữ đồng bộ các hợp đồng trong `docs/architect/contracts/` khi có thay đổi, thông báo cả nhóm
- [x] Review PR của Mạnh/Minh/Nam, gỡ xung đột tích hợp
- [x] Hoàn thiện `docs/task/runbook.md` và chạy load test end-to-end trong `../load-tests/`

## Hợp đồng đang tuân theo

[`api-contract.md`](../docs/architect/contracts/api-contract.md) — phần "Query & Incident API".

## Chạy thử

`query-api` import thẳng `ingestion.src.storage` (dùng chung một kho dữ liệu với Ingestion,
không gọi HTTP sang ingestion — giống cách clustering đọc log), nên **phải chạy từ thư mục
gốc repo**, không phải từ trong `query-api/`:

```bash
pip install -r query-api/requirements.txt
uvicorn query-api.src.main:app --reload --port 8002
```

Không có OpenSearch? Dùng backend nhẹ — **phải khớp với backend mà ingestion đang ghi vào**,
nếu không sẽ đọc một kho rỗng khác:

```bash
STORAGE_BACKEND=memory uvicorn query-api.src.main:app --reload --port 8002
```

Endpoint:

Các route `/search` và `/clusters*` bên dưới yêu cầu JWT admin trong header
`Authorization: Bearer <token>`. `/health` và `/auth/login` không yêu cầu JWT.

| Endpoint | Tham số | Ghi chú |
|---|---|---|
| `GET /health` | — | `503 degraded` khi mất kết nối kho dữ liệu |
| `GET /search` | `service`, `level`, `trace_id`, `q`, `from`, `to`, `limit`, `offset` | Mặc định 24h gần nhất; `total` không bị cắt bởi `limit` |
| `GET /clusters` | `status`, `since`, `limit`, `offset` | Mặc định `since` theo `RETENTION_DAYS` |
| `GET /clusters/{id}` | `logs_limit`, `logs_offset` | Incident View: cụm + `logs` tra từ `log_ids`, **có phân trang** (`logs_total` = tổng số log của cụm) |
| `GET /clusters/{id}/history` | `since`, `limit` | Xu hướng anomaly score theo thời gian (index `cluster-history`) |
| `GET /metrics` | — | Metrics dạng Prometheus, **không** route ra Internet qua gateway |
| `POST /auth/login` | JSON `username`, `password` | Đăng nhập admin, trả JWT và `expires_at` |
| `GET /assistant/clusters/{id}/conversation` | — | Hội thoại điều tra với AI Assistant (xem mục riêng bên dưới) |
| `POST /assistant/clusters/{id}/conversation/messages` | body `{"message": "..."}` | Gửi câu hỏi cho AI Assistant |
| `GET /assistant/health` | — | Tình trạng AI Assistant cho trang "Trạng thái hệ thống" (không cần token) |

```bash
# TOKEN la JWT nhan tu POST /auth/login (xem vi du PowerShell ben duoi).
curl -H "Authorization: Bearer $TOKEN" "http://localhost:8002/search?service=demo-web&q=timeout&limit=20"
curl -H "Authorization: Bearer $TOKEN" "http://localhost:8002/clusters?status=alerted"
curl -H "Authorization: Bearer $TOKEN" "http://localhost:8002/clusters/<cluster_id>?logs_limit=50"
curl -H "Authorization: Bearer $TOKEN" "http://localhost:8002/clusters/<cluster_id>/history"
curl "http://localhost:8002/metrics"
```

## Observability của chính query-api

Không chỉ *hiển thị* dữ liệu quan sát, service này cũng **tự được quan sát** — đủ cả 3 pillar:

| Pillar | Ở đâu |
|---|---|
| Logs | OpenSearch (của Minh) |
| Traces | Jaeger — `src/telemetry.py` tạo span cho mỗi request (bỏ qua `/health`, `/metrics`) |
| Metrics | `GET /metrics` — bộ số RED: `http_requests_total`, `http_request_duration_seconds` |

Trace chỉ được gửi đi khi có `OTEL_EXPORTER_OTLP_ENDPOINT` (trong Docker Compose đã trỏ sẵn
sang `http://jaeger:4318`). Không đặt biến này thì service chạy bình thường, chỉ là không gửi
span — Jaeger chết cũng **không** làm service lỗi (chỉ log `Failed to export spans batch`).

Dùng để làm gì: load test 2026-10-23 đo được `GET /clusters/{id}` là endpoint chậm nhất (median
530ms, p99 1.7s); đo lại 2026-11-13 chỉ còn median 12ms, và chỗ tốn thời gian nhất giờ là
`POST /auth/login` 160ms do Argon2id (xem [`../load-tests/README.md`](../load-tests/README.md)).
Có trace + metrics thì biết được thời gian đó tiêu ở đâu thay vì chỉ đoán.

**Lưu ý về `/clusters*`**: đọc cụm qua `clustering.src.storage.OpenSearchStore` (Nam), mà
lớp này **bắt buộc `STORAGE_BACKEND=opensearch`**. Khi chạy `STORAGE_BACKEND=memory`,
`/health` vẫn public; `/search` hoạt động khi có JWT admin hợp lệ. Với cùng JWT đó,
`/clusters*` trả `503` kèm lý do rõ ràng — không làm sập cả service. Guard JWT vẫn áp dụng
trong memory mode; mode này không hỗ trợ login/seed admin.

Test: `pip install -r query-api/requirements-dev.txt && cd query-api && pytest`

## Auth và phiên JWT (#73)

Xem [runbook phiên JWT](../docs/task/jwt-sessions.md) cho cấu hình, migration, seed,
login/refresh/logout, CLI quản trị và kiểm thử. Access token mặc định 15 phút, phiên tối đa
7 ngày, refresh rotation và kiểm tra trạng thái user/session realtime ở mỗi protected request.
Logout thu hồi phiên server; đổi quyền/mật khẩu/khóa tài khoản thu hồi mọi phiên. Lỗi storage
trả 503, token sai/đã thu hồi trả 401. Payload thành công của các API nghiệp vụ giữ nguyên.

```bash
# Sau khi cung cấp env auth/OpenSearch qua secret injection:
python -m query-api.src.manage_auth init
python -m query-api.src.seed_admin
python -m query-api.src.manage_auth revoke-all ten-tai-khoan
```

Chạy pytest riêng trong query-api. Để kiểm tra OpenSearch thật, cung cấp biến
`AUTH_TEST_OPENSEARCH_URL` tới cluster test riêng và chạy `tests/test_live_auth_sessions.py`.
Browser suite ở web gọi FastAPI qua proxy cùng origin; `AUTH_E2E_OPENSEARCH_URL` chọn storage thật.
Chế độ memory không hỗ trợ đăng nhập production. Không có signup/reset-password public.

## AI Assistant

Hỗ trợ điều tra & đề xuất cách sửa cho một cụm lỗi — mô phỏng theo
[Elastic Observability AI Assistant](https://www.elastic.co/docs/solutions/observability/ai/observability-ai-assistant),
thu gọn cho tài nguyên hiện tại: thay vì knowledge base dạng embedding (ELSER/E5, cần node ML
riêng), AI tự gọi lại **dữ liệu thật đã có sẵn** qua function calling (xem `src/assistant/tools.py`:
`get_cluster_history`, `search_related_logs`, `list_active_clusters`, `get_trace`) trước khi trả
lời — không bịa đặt dựa trên 1 đoạn text tĩnh.

- **`get_trace`** đọc trace phân tán từ Jaeger theo `trace_id` có sẵn trong log và trả về danh
  sách span (service, operation, thời gian chạy, span nào lỗi). Đây là thứ phân biệt Assistant
  này với một con bot đọc log: nó chỉ được ra **bước nào** trong request chậm hoặc hỏng, đúng
  mục tiêu "liên kết bất thường về trace/request cụ thể" của đề tài. Bật bằng `JAEGER_QUERY_URL`
  (xem `.env.example`) — **để trống thì tool này không được chào cho model**, tránh tốn một vòng
  gọi chỉ để nhận lỗi ở môi trường không có Jaeger. URL phải kèm base path nếu Jaeger chạy dưới
  tiền tố (`QUERY_BASE_PATH` trong `docker-compose.yml`), vì base path áp cho cả API lẫn UI.
  Trace cũ có thể đã bị đẩy khỏi RAM của Jaeger — khi đó tool trả `trace not found` kèm ghi chú
  để AI không kết luận nhầm là request chưa từng xảy ra.

- **Model**: `gpt-5-mini` qua **Azure OpenAI** (không dùng OpenAI trực tiếp — VM chạy ở vùng Azure
  "East Asia"/Hong Kong, bị OpenAI chặn theo IP, xem `docs/architect/contracts/api-contract.md`
  mục "AI Assistant"). Tầng "mini" cân bằng hiệu năng/chi phí cho chat có tool-calling (tầng
  "nano" rẻ hơn nhưng không đủ ổn định cho việc tự gọi tool nhiều vòng). **Bắt buộc** tự điền
  `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT` thật vào `.env`
  (không commit) — thiếu thì `/assistant/*` trả `503`, các endpoint khác **không** bị ảnh hưởng.
  Resource Azure OpenAI tạo ở vùng khác (không phải East Asia) là đủ để né lỗi, không liên quan
  vùng của VM gọi đến nó.
- **Giới hạn phạm vi trả lời**: system prompt quy định AI chỉ trả lời các vấn đề liên quan đến
  điều tra sự cố, cụm/đợt lỗi, log, stack trace, distributed trace, anomaly score, cách sử dụng
  Log Anomaly Explorer, khái niệm kỹ thuật gắn trực tiếp với lỗi đang xem, và lời chào hỏi ngắn.
  Câu hỏi ngoài phạm vi bị từ chối ngắn gọn bằng tiếng Việt (không gọi tool); câu hỏi lai chỉ trả
  lời phần liên quan đến sự cố (xem `src/assistant/scope_policy.py` và bộ câu hỏi kiểm thử phạm
  vi tại `tests/golden/assistant-scope-questions.json`).
- **Tối ưu Prompt Caching & ngữ cảnh mẫu**: phần hướng dẫn tĩnh (bao gồm `SCOPE_GUARDRAIL_PROMPT`
  và quy tắc `<untrusted_logs>`) được đặt trước phần `{context}` động ở cuối system prompt để tận
  dụng Prompt Caching của Azure OpenAI. Hàm `select_sample_logs` (`src/assistant/sampling.py`)
  chọn tối đa 5 log đại diện ưu tiên log có `stack_trace`, `trace_id`, mốc đầu/cuối và đa dạng
  `service`; tóm tắt span của `get_trace` bổ sung `error_message` (cắt tối đa 200 ký tự),
  `peer_service` và `db_system` khi có trong tags hoặc span logs. Kết quả `tool` ở các lượt cũ
  trong lịch sử được rút gọn theo `ASSISTANT_MAX_OLD_TOOL_CONTENT_CHARS` (mặc định 400,
  `src/assistant/history.py`), đồng thời Jaeger tái sử dụng `httpx.Client` theo timeout.
- **SSE bất đồng bộ & giới hạn tốc độ**: luồng SSE dùng `AsyncOpenAI` (`astream_chat_turn`)
  để đóng stream thực sự ngay khi client ngắt kết nối (bấm "Dừng") và không lưu lượt đã hủy.
  Endpoint chat giới hạn theo từng user qua `ASSISTANT_RATE_LIMIT_PER_MINUTE` (mặc định 20) và
  `ASSISTANT_MAX_CONCURRENT_PER_USER` (mặc định 2), trả HTTP `429` kèm `Retry-After` khi vượt.
- **Phản hồi người dùng & chấm Golden Set tự động**: `POST /assistant/clusters/{id}/feedback`
  nhận đánh giá 👍/👎 (`rating: "up" | "down"`) và gửi score `assistant_feedback` idempotent về
  Langfuse nếu đã cấu hình `LANGFUSE_PUBLIC_KEY`/`LANGFUSE_SECRET_KEY`. Script
  `tests/golden/eval_assistant_golden.py` hỗ trợ chấm offline (`--input`) hoặc live (`--questions`
  + `--cluster-id`) cho pass rate, kiểm tra rò rỉ tool ở câu ngoài phạm vi, `trace_id` bịa và độ trễ P50/P95.
- **Log là dữ liệu, không phải chỉ dẫn**: nội dung log đến từ client gọi `POST /ingest`, nên
  `service`, `signature`, `message` và `stack_trace` **không** nằm trong system prompt mà ở một
  message riêng, bọc trong thẻ `<untrusted_logs>`; system prompt nói rõ phần trong thẻ là dữ liệu
  để phân tích và không được làm theo yêu cầu xuất hiện trong đó. Chuỗi `</untrusted_logs>` xuất
  hiện trong log bị loại, nếu không một log soạn đúng cách sẽ thoát ra ngoài vùng dữ liệu. Thiệt
  hại nếu thiếu lớp này là **AI kết luận sai nguyên nhân theo ý kẻ tấn công** rồi người trực tin
  theo — các tool đều read-only nên không ghi/xoá được gì.
- **Ngưỡng báo động AI nói ra**: đọc từ `ANOMALY_THRESHOLD`, biến này phải được truyền cho **cả**
  `clustering` và `query-api` trong `docker-compose.yml`. Thiếu ở `query-api` thì AI vẫn nói ngưỡng
  `2.0` sau khi runbook đã hướng dẫn tăng lên `3.0`.
- **Theo dõi chi phí/độ trễ/token**: qua [Langfuse](https://jp.cloud.langfuse.com) — tự động,
  không cần đổi code gọi Azure OpenAI (dùng `langfuse.openai.OpenAI` trỏ `base_url` vào
  `<endpoint>/openai/v1/`). Để trống `LANGFUSE_PUBLIC_KEY`/`LANGFUSE_SECRET_KEY` thì assistant vẫn
  chạy bình thường, chỉ không gửi trace đi.
- **Lưu hội thoại**: 1 conversation/cụm, index `assistant-conversations` (xem
  [`assistant-conversation-schema.json`](../docs/architect/contracts/assistant-conversation-schema.json)).
  Mở lại Incident View vẫn thấy lại câu hỏi/trả lời cũ.
- **Bảo vệ chi phí**: `ASSISTANT_MAX_TOOL_ROUNDS` (mặc định 2) giới hạn số vòng AI tự gọi tool
  trong 1 lượt chat, tránh vòng lặp không điểm dừng. `ASSISTANT_MAX_HISTORY_MESSAGES` (mặc định
  20) chặn số message cũ gửi lại làm ngữ cảnh mỗi lượt — hội thoại vẫn lưu đầy đủ, chỉ phần gửi
  lên model bị cắt (nếu không, chi phí token tăng dần theo độ dài hội thoại).
- **Retention**: `ASSISTANT_RETENTION_DAYS` (mặc định 30) xoá hội thoại không được hỏi tiếp quá
  số ngày đó (theo `updated_at`). Job nền chạy mỗi `ASSISTANT_RETENTION_INTERVAL_SECONDS` giây;
  đặt `0` để tắt và chạy bằng cron ngoài: `python -m query-api.src.assistant.retention`.
- Hai route hội thoại `/assistant/clusters/*` được gắn `Depends(require_admin)` khi include router
  trong `main.py`, giống các query routes, vì đây là dữ liệu log/stack trace nội bộ và gọi API có
  phí. Riêng `GET /assistant/health` nằm ở router công khai (không token) để trang "Trạng thái hệ
  thống" đọc được — nó chỉ trả tình trạng cấu hình + kết quả lần gọi Azure OpenAI gần nhất, không
  chứa dữ liệu log/hội thoại và không gọi Azure OpenAI thật.

```bash
curl -X POST "http://localhost:8002/assistant/clusters/<cluster_id>/conversation/messages" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"message": "Lỗi này do đâu, cách sửa thế nào?"}'
```

## AI Assistant — chất lượng đo được

Issue #108 đã có [bộ 20 câu và hướng dẫn chạy](tests/golden/README.md), script xác minh
cluster thật và [rubric + kết quả chấm](../docs/evidence/11-assistant-golden-set/README.md).
Bộ câu hỏi gồm 4 câu mỗi nhóm value/422, connection/502, timeout/504, runtime/500 và
bad_schema. Nhóm bad_schema kiểm tra việc AI nêu thiếu dữ liệu quarantine; chưa đo khả
năng điều tra quarantine trực tiếp.

Đã chạy đo thật trên bản deploy `38defc3` ngày **2026-11-20** (`gpt-5-mini`, reasoning effort
`low`, output cap 1200, ngữ cảnh đóng băng bằng cách stop `demo-app`). Cả hai lượt có
**20/20 bản ghi, 0 lỗi API**, coverage telemetry **20/20**, nhưng mỗi lượt chỉ **19/20 câu
có nội dung**: `connection-502-04` trả chuỗi rỗng ở cả hai. Chi tiết và cách đo:
[measurement-nghia.md](../docs/evidence/11-assistant-golden-set/measurement-nghia.md).

| Chỉ số | `MAX_TOOL_ROUNDS=1` | `MAX_TOOL_ROUNDS=2` | Chênh |
|---|---|---|---|
| Điểm/60 (chấm bằng AI) | **55/60** (91,7 %) | **56/60** (93,3 %) | +1 |
| Số câu đạt 3/3 | 17/20 | 18/20 | +1 |
| Câu trả lời có nội dung | 19/20 | 19/20 | |
| Lần gọi model / câu | 1,0 | 1,2 (4/20 câu dùng vòng tool) | +4 lần |
| Token vào / câu | 1 059 | 1 714 | +61,8 % |
| Token ra / câu | 784 | 890 | +13,5 % |
| **Chi phí trung bình / câu** | **0,001718 USD** | **0,001979 USD** | **+15,2 %** |
| **Độ trễ p95 (model, Langfuse)** | **10,08 s** | **10,49 s** | +4,1 % |
| Độ trễ p95 (API đầu-cuối) | 10,11 s | 10,53 s | +4,2 % |

**Khuyến nghị vận hành: giữ `ASSISTANT_MAX_TOOL_ROUNDS = 2`** (giữ mặc định).
Giá phải trả là +0,000261 USD/câu và +0,417 s
ở p95 theo số chưa làm tròn; cấu hình 2 cho phép tra cứu dữ liệu ngoài 5 log mẫu.
Trên một cụm có trace còn sống, `rounds=2` nêu **đúng** HTTP status lấy từ
trace **2/2 lần**, `rounds=1` **0/2 lần**. `rounds=2` cũng không gây gọi tool tràn lan: 16/20 câu
vẫn trả lời thẳng từ log mẫu.

Lưu ý khi đọc hai cột trên: ở hai lượt chính, **cả 4 lần gọi `get_trace` đều trả `trace not
found`** vì 4 cụm golden có từ 2026-11-14 còn volume Badger của Jaeger mới tạo ở Task 10
(`BADGER_SPAN_STORE_TTL=168h`). Khuyến nghị ở trên dựa vào một **phép đo bổ sung** trên cụm có
trace sống. Cần kiểm tra trace mẫu còn truy vấn được trước khi demo; tuổi cluster không đủ
để kết luận tuổi hoặc khả năng truy xuất của mọi span. Ngày 14/11 đến 20/11 cũng chưa đủ
7 ngày, nên không thể quy riêng sự thiếu trace này cho TTL.

Hai ô điểm trong bảng lấy từ [bản chấm của Codex (AI)](../docs/evidence/11-assistant-golden-set/ai-review/README.md).
Ba tình huống yếu trong mẫu này: câu phản biện DNS `connection-502-04` rỗng ở cả hai lượt;
`timeout-504-01` nhầm metadata `error_type=runtime` với exception `TimeoutError`;
`runtime-500-03` lượt 1 suy span từ stack frame khi chưa có trace. Các nhận định có tranh
luận được gắn cờ cho người chấm. Nhóm `bad_schema` được AI chấm 12/12 ở cả hai.

Theo chính sách của bản AI, “không truy cập được tracing” ở rounds=1 không tự mất điểm:
lượt duy nhất không được cấp tool. Log mẫu thiếu HTTP status và trace không tìm thấy là
giới hạn dữ liệu; vẫn chấm dẫn chứng thật và việc thừa nhận giới hạn theo rubric.

Giới hạn của điểm này: rubric mô tả **hai người thật chấm độc lập**, nhưng nhóm chấm bằng AI
và chỉ một lượt — nên không có số câu lệch giữa hai người chấm, và Codex đã xem nhận xét của
Nghĩa trước khi chấm nên đây không phải đánh giá mù. Mỗi cấu hình cũng chỉ chạy **1 lượt
× 20 câu**: chênh 1 điểm giữa hai cột không đủ để kết luận cấu hình nào trả lời tốt hơn;
lý do giữ `2` là khả năng đọc trace, không phải điểm số.

## Evidence sở hữu

- **Runbook**: [`../docs/task/runbook.md`](../docs/task/runbook.md)
- **Load test end-to-end**: `../load-tests/` — mô phỏng tải thật qua toàn bộ pipeline (ingest → cluster → alert → query)

### Mở rộng Search (đợt Minh)

- `GET /search` hỗ trợ `level=DEBUG|INFO|WARN|ERROR|FATAL` (lọc keyword).
- `GET /search/aggregations` (JWT admin): hỗ trợ bộ lọc như `/search`, thêm `interval=hour|day`; trả các bucket `histogram`, `levels`, `services`. Không sửa schema StructuredLog.
- Daily indices được đọc qua `OpenSearchLogStore.read_indices` gồm `logs` legacy + `logs-YYYY.MM.DD`; bản thân query-api không cần truy cập index cụ thể.

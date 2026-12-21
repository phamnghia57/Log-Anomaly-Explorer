# API Contract

Hợp đồng giữa tầng dữ liệu (ingestion, clustering) và query-api (Nghĩa). Đóng băng ở Ngày 0 — mọi thay đổi phải thông báo cho cả nhóm trước khi sửa.

> **Bổ sung (đợt nâng cấp 2026-10-24)**: thêm `GET /clusters/{cluster_id}/history` (xu hướng
> anomaly score) và mục "Auth (dự kiến)" ở cuối file — không đổi/không đụng bất kỳ phần nào đã
> đóng băng phía trên.

## Ingestion Service (Minh)

### `POST /ingest`
Nhận một structured log, validate theo [`log-schema.json`](./log-schema.json).

- **Request body**: theo `log-schema.json`
- **Response 202**: `{ "accepted": true, "log_id": "<id>" }`
- **Response 400**: log sai schema → đưa vào quarantine, không chèn vào index chính
  ```json
  { "accepted": false, "reason": "schema_validation_failed", "details": "..." }
  ```

### `POST /ingest/batch` (bổ sung tương thích)
Nhận **JSON array** 1..`INGEST_MAX_BATCH_SIZE` structured logs (`log-schema.json` không đổi).
- **202**: `{ "accepted": true, "accepted_count": 2, "log_ids": ["...", "..."] }`
- **400**: bất kỳ item không hợp lệ → quarantine các item sai, không ghi item nào của batch, `{ "accepted": false, "reason": "schema_validation_failed", "errors": [{ "index": 0, "details": ["..."] }] }`.
- **422**: body không phải `list[object]`; **429**: vượt RPS (header `Retry-After: 1`); **503**: storage không khả dụng (Bulk có thể đã ghi một phần). Giới hạn rate tính cho cả `/ingest` và `/ingest/batch` theo process.


## Query & Incident API (Nghĩa)

### `GET /search`
Tìm log thô theo field — **không phải** semantic/vector search.

| Query param | Kiểu | Bắt buộc |
|---|---|---|
| `from`, `to` | ISO 8601 datetime | Không (mặc định 24h gần nhất) |
| `service` | string | Không |
| `trace_id` | string | Không |
| `level` | `DEBUG` / `INFO` / `WARN` / `ERROR` / `FATAL` | Không |
| `q` | string (full-text trên `message`) | Không |

Response: danh sách log theo `log-schema.json`, kèm `total`.

### `GET /search/aggregations` (JWT admin)
Nhận cùng các bộ lọc `service`, `level`, `trace_id`, `q`, `from`, `to`, thêm `interval=hour|day` (mặc định hour); khi không có `from`/`to`, mặc định 24h.

```json
{
  "histogram": [{"time": "2026-11-02T10:00:00.000Z", "count": 12}],
  "levels": [{"key": "ERROR", "count": 8}],
  "services": [{"key": "demo-web", "count": 12}]
}
```


### `GET /clusters`
Danh sách cụm bất thường, đọc từ dữ liệu do Nam ghi theo [`cluster-record.schema.json`](./cluster-record.schema.json).

| Query param | Kiểu | Ghi chú |
|---|---|---|
| `status` | `anomalous` \| `alerted` \| `normal` | Lọc theo trạng thái |
| `since` | ISO 8601 datetime | Mặc định theo retention hiện hành |

### `GET /clusters/triage`

Bốn chế độ Dashboard dùng chung danh sách theo **đợt hiện tại** của mỗi cụm. Yêu cầu Bearer JWT admin.

| Query param | Giá trị |
|---|---|
| `mode` | `needs_attention` (mặc định), `resolved`, `all` |
| `work` | Chỉ với `needs_attention`. `all`, `unassigned`, `pending`, `in_progress`, `mine` hoặc `pending_mine` |
| `assignee` | Tên đăng nhập người phụ trách, chỉ với `needs_attention` |
| `since` | ISO 8601 datetime, lọc theo `last_seen` như `GET /clusters` |
| `status`, `service` | Bộ lọc phát hiện (`normal`, `anomalous`, `alerted`) và tên service (`unknown` nếu thiếu) |
| `sort`, `direction` | `default` (mặc định), `last_seen`, `score`, `logs`; `asc` hoặc `desc` (mặc định) |
| `limit`, `offset` | Mặc định 25 và 0. `limit` tối đa 100 |

Trả `{ total, clusters, detection_counts, service_counts, mode_counts, work_counts, incident_available }`. Các hàng
là dữ liệu cụm với `logs_total` thay cho `log_ids`, và `handling` chứa `episode_id`,
`status` (`open`, `acknowledged`, `resolved`), `revision` và các trường `assigned_to/by/at`, `acknowledged_by/at`, `resolved_by/at`.
`handling: null` khi không có đợt hoặc `incident_available: false`. `total` đếm
toàn bộ kết quả sau lọc. Số đếm `mode_counts` theo bộ lọc phát hiện và service trước khi phân trang.
`work_counts` tính thêm người phụ trách, `mine` gồm cả đang chờ và đã tiếp nhận.
Danh tính của người xem lấy từ phiên đăng nhập.

`needs_attention` ưu tiên chưa phân công, chờ tiếp nhận, rồi đang xử lý và mặc định xếp theo
`last_seen` giảm dần trong mỗi nhóm. `resolved` mặc định xếp theo thời điểm đóng,
`all` theo score. Các hàng bằng nhau được xếp theo `cluster_id` tăng dần.
Nếu kho incident không khả dụng, `needs_attention` và `resolved` trả HTTP 503
với `error: incident_storage_unavailable`. `all` vẫn trả dữ liệu cụm với `incident_available: false`.

### `GET /clusters/triage/notifications`

Chuông hiển thị các đợt `open` có `assigned_to` trùng với `sub` của JWT admin.
Không nhận tên tài khoản từ client. Kết quả độc lập với bộ lọc và khoảng thời gian
Dashboard. Đọc danh sách không thay đổi trạng thái hoặc quy tắc gửi cảnh báo.

- `limit` mặc định 8, tối đa 25. `offset` mặc định 0. Tổng hai tham số tối đa 10.000.
- `total` đếm toàn bộ việc chờ người đăng nhập nhận. `items` xếp theo `assigned_at`
  giảm dần, sau đó `episode_id` tăng dần. Mỗi mục gồm `cluster_id`, `episode_id`,
  `episode`, `revision`, `service`, `signature`, `assigned_by` và `assigned_at`.
- Trả `Cache-Control: private, no-store`. Lỗi kho sự cố hoặc kết quả thiếu trả 503.
  Phiên không hợp lệ trả 401. Tham số phân trang sai trả 422.
- Khi tiếp nhận, chuyển sang người khác, trả việc hoặc đóng, mục sẽ rời danh sách.
  Đợt mới chỉ hiện khi được giao lại.

### `GET /clusters/triage/assignees`

Yêu cầu Bearer JWT admin. Trả `{ viewer, usernames }` gồm tên người đăng nhập và các tên admin còn hoạt động.

### `GET /clusters/{cluster_id}`
Chi tiết một cụm — dùng cho Incident View.

| Query param | Kiểu | Ghi chú |
|---|---|---|
| `logs_limit` | int | Số log trả về mỗi trang. Mặc định 100, tối đa 1000 |
| `logs_offset` | int | Mặc định 0 |

Response:
```json
{
  "cluster_id": "...",
  "score": 0.0,
  "status": "anomalous",
  "logs": [ /* StructuredLog[] theo log-schema.json, tra ve tu log_ids */ ],
  "logs_total": 0,
  "trace_ids": ["..."]
}
```

`logs` được **phân trang** — một cụm có thể gồm hàng trăm log, trả hết trong một response từng
làm endpoint này chậm nhất hệ thống (đo 2026-10-23, trước khi phân trang: median 530ms, p99
1.7s; đo lại 2026-11-13: median 12ms, p99 52ms — xem `load-tests/README.md`).
`logs_total` là tổng số `log_ids` của cụm (không bị cắt bởi `logs_limit`), để UI biết còn bao
nhiêu log chưa tải. Lưu ý `len(logs)` có thể **nhỏ hơn** số lượng yêu cầu nếu log trong trang đó
đã bị retention xoá.

Chi tiết cũng trả `incident` với `episode_id`, `status` (`open`, `acknowledged`,
`resolved`), `window_from`, `window_to` và thông tin người thao tác sau khi lưu.
`incident: null` cho biết kho xử lý sự cố không khả dụng. `detected_at` là thời
điểm log bất thường đầu tiên của đợt, có thể thiếu ở bản ghi cũ. Thao tác đóng
không đổi mốc này khi người dùng chỉnh khoảng bằng chứng.

### `GET /clusters/{cluster_id}/episodes`

Cần Bearer JWT admin. Trả `{ current, history, next_before }`. `current` theo
cùng quy tắc với Incident View. `history` chứa các đợt đã đóng trước đợt hiện tại,
giảm dần theo số thứ tự đợt. `limit` mặc định 20, tối đa 50. Nếu `next_before`
khác `null`, truyền giá trị đó vào `before` để đọc trang tiếp theo.

### `GET /clusters/{cluster_id}/episodes/{episode_id}/evidence`

Cần Bearer JWT admin. Đọc bằng chứng của đợt hiện tại hoặc đợt đã đóng của chính
cụm đó. Khoảng bằng chứng dùng cận `[window_from, window_to)`, giới hạn thêm bởi
lần đóng trước và lần đóng của đợt đang xem. Đọc tối đa 100 cửa sổ, 50 log mẫu
và kiểm tra tối đa 5 trace mẫu qua Jaeger. Trả
`{ window_from, window_to, logs, missing_logs, traces, incomplete, truncated }`. Log đã qua retention
được tính vào `missing_logs` khi còn tham chiếu. Điểm lịch sử cũ có thể thiếu
tham chiếu. Trace có `trace_id` và `status` là `available`, `not_found`,
`unavailable` hoặc `unconfigured`.

Hai API trả 404 nếu ID không tồn tại hoặc đợt không thuộc cụm, và 503 nếu kho
dữ liệu chưa khả dụng.

### `PATCH /clusters/{cluster_id}`

Yêu cầu Bearer JWT admin. Gửi `episode_id`, `action` và `expected_revision` từ lần đọc gần nhất.
Trường phiên bản bắt buộc với ba thao tác phân công. Đợt cũ hoặc chưa ghi có phiên bản 0.

- `assign` giao việc chưa có chủ cho một admin khác qua `assigned_to`.
- `reassign` chuyển cho admin khác, cần `assigned_to` và `reason`. `unassign` trả việc, cần `reason` (1–500 ký tự).
- Giao, chuyển hoặc trả đều giữ `open` để tiếp tục xét cảnh báo. `acknowledge` cho phép tự nhận việc trống hoặc nhận việc được giao cho chính mình.
- Mỗi thay đổi ghi vào `assignment_history` của đợt gồm `action, actor, from_user, to_user, at, reason`. Đợt mới bắt đầu với lịch sử rỗng.
- Mọi admin có thể đóng bằng `resolve`. Thao tác này cần `disposition` (`confirmed_incident` hoặc `false_positive`),
`note` và khoảng `[window_from, window_to)` có múi giờ. Trả 200 với bản ghi
incident, 404 khi thiếu cluster, 409 khi đợt hoặc trạng thái đã thay đổi, 422
khi body sai và 503 khi kho không khả dụng. Có thể đóng trực tiếp từ trạng thái
open. Detector vẫn cung cấp `status` của cluster và biểu đồ score.

### `GET /clusters/{cluster_id}/history`
Lịch sử anomaly score theo thời gian của **một cụm** — dùng vẽ biểu đồ xu hướng trong Incident
View (khác `GET /clusters/{cluster_id}`: endpoint đó chỉ trả 1 điểm số hiện tại). Đọc từ index
`cluster-history` (`HISTORY_INDEX` trong `.env`, mặc định `cluster-history`), ghi theo
[`cluster-history-schema.json`](./cluster-history-schema.json) — **Nam ghi mỗi chu kỳ tính
toán** (1 điểm/chu kỳ/cụm), **không đụng** `cluster-record.schema.json`.

| Query param | Kiểu | Ghi chú |
|---|---|---|
| `since` | ISO 8601 datetime | Mặc định theo retention hiện hành (giống `GET /clusters`) |
| `limit` | int | Mặc định 100, tối đa 1000 |

Response (sắp theo `recorded_at` tăng dần, để vẽ chart trái→phải theo thời gian):
```json
{
  "cluster_id": "...",
  "points": [
    { "recorded_at": "...", "score": 0.0, "status": "anomalous" }
  ]
}
```

404 nếu `cluster_id` không tồn tại trong `clusters` (dùng `GET /clusters/{cluster_id}` để biết
cụm có tồn tại không). `points` rỗng là hợp lệ (cụm tồn tại nhưng clustering chưa ghi history —
ví dụ trước khi Nam triển khai phần ghi).

## Alert (Nam → kênh thông báo ngoài)

Khi `score > ngưỡng`, Clustering service tự gọi webhook/email cấu hình sẵn — **không** đi qua query-api. Payload tối thiểu:

```json
{
  "cluster_id": "...",
  "score": 0.0,
  "service": "...",
  "first_seen": "...",
  "trace_id": "...",
  "signature": "connection timeout after <NUM> ms",
  "incident_url": "https://<web-domain>/clusters/<URL-encoded-cluster-id>"
}
```

`trace_id` là **một trace đại diện** của cụm (phần tử đầu trong `trace_ids` của
[`cluster-record.schema.json`](./cluster-record.schema.json)), để kênh nhận alert ghép được link
mở thẳng trace đó trên Jaeger: `https://<domain>/jaeger/trace/<trace_id>`. Key **luôn có mặt**,
giá trị `null` khi cụm không có trace nào — bên nhận không cần xử lý trường hợp thiếu key.

`signature` là mẫu lỗi chuẩn hóa; chuỗi rỗng nếu record cũ chưa có mẫu.
`incident_url` luôn có mặt, bằng `null` khi chưa đặt `ALERT_WEB_BASE_URL`; nếu có,
URL trỏ tới frontend Incident View `/clusters/{cluster_id}` với ID được URL-encode.
Người nhận bấm link trong email; frontend yêu cầu đăng nhập và quay lại trang đó
sau khi xác thực. Đây là hai field bổ sung, giữ nguyên các field hiện có.

Worker gửi một digest mỗi chu kỳ: `alerts` chứa các phần tử theo cấu trúc trên,
`count` là số alert, `window_to` là mốc cuối cửa sổ (có thể `null` với caller cũ),
`subject` và `message` là nội dung thông báo. Các field của alert đầu tiên vẫn có
ở top-level để tương thích consumer cũ. Incident đã `acknowledged` không được gửi;
nếu đọc incident lỗi `StorageError`, worker cảnh báo và vẫn xét gửi theo ngưỡng/cooldown.

### `GET /clustering/health`

Health public cho tiến độ clustering. Trả 200 với `status="ok"` và
`last_processed_at` (UTC) khi worker hoàn tất chu kỳ gần đây. Trả 503 với
`status="degraded"` và `reason` là `missing`, `stale` hoặc `storage_unavailable`
khi chưa có heartbeat, quá ba chu kỳ `WINDOW_SECONDS` hoặc không đọc được kho.
Worker cập nhật cả khi không có cụm. Replay bằng `--window-to` không cập nhật heartbeat.

## Auth — persistent sessions (#73)

Design/rollout proposed for review through Draft PR #74. Existing query/ingestion/cluster response
contracts remain unchanged. Operators initialize the users mapping and `auth-sessions`
index explicitly; there is no public registration or password-reset endpoint.

- `POST /auth/login` accepts JSON `{username, password}`. Success 200 returns `{token, expires_at, session_id}`
  with a rotating refresh cookie; invalid credentials/account 401, invalid JSON/fields
  422 with sanitized `detail="Invalid login request"`, unavailable auth/storage 503.
  A depleted per-account login budget returns 429 with `Retry-After` in seconds.
- `POST /auth/refresh` authenticates with the refresh cookie. A tab with an established
  session sends `{expected_session_id}`. If it differs from the verified cookie, the API
  returns 401 before rotation. On success, 200 returns the login response shape and rotates
  the cookie. Invalid, expired, or reused refresh credentials return 401. Reuse revokes the
  associated session. Storage or configuration failure returns 503.
- `GET /auth/profile` and `PATCH /auth/profile` require Bearer and the auth CSRF header.
  Both return the caller's `{username, display_name}`. PATCH accepts `{display_name}`
  only, up to 64 characters. A blank name restores the username.
- `POST /auth/password` requires Bearer, matching refresh cookie and
  `{current_password, new_password}`. Choose a different, nonblank password of 15–128
  characters. Returns the login shape and rotates the cookie for the same session.
  All other sessions lose access. Incorrect password returns 400, invalid input 422,
  throttled attempts 429, concurrent changes 409. A 409 with
  `X-Auth-Reason: password_changed` means the password was saved but the browser
  must sign in again using the new password.
- `POST /auth/logout` revokes the session identified by a verified cookie or valid Bearer
  access token. The browser sends `{expected_session_id}` to identify the intended session.
  The API returns 204 after revocation or when that verified session is already revoked.
  It clears the cookie if it belongs to the target session. It returns 401 when credentials
  cannot confirm the target and 503 when the session store is unavailable.
- Every auth POST requires `X-CSRF-Protection: 1`. If `Origin` is supplied it must match
  `AUTH_ALLOWED_ORIGINS`; `null` is rejected. Origin/CSRF failure is 403. Every auth response
  (including errors) has `Cache-Control: no-store` and `Pragma: no-cache`.
- Cookie `lae_refresh`: HttpOnly, Secure by default, SameSite=Lax, host-only,
  `Path=/api/auth`, absolute lifetime 7 days. The browser calls `/api/auth/*` on its own
  origin through Vercel/Vite; upstream FastAPI paths remain `/auth/*`.
- Access JWT: HS256, `sub`, `role=admin`, `sid`, `ver`, `token_use=access`, `iat`, `exp`.
  Default lifetime 900 seconds, capped at session expiry. Refresh JWT has `token_use=refresh`
  and random `jti`; rotation does not extend the absolute session expiry. Types cannot substitute
  for each other. JWT_SECRET is mandatory (at least 32 UTF-8 bytes); algorithms are allowlisted.
- Protected query/aggregation/assistant routes require `Authorization: Bearer <access JWT>`.
  Every request reads the current user and session by ID in realtime. Missing, disabled,
  non-admin, revoked, expired or version-mismatched identity/session is 401 with the existing
  generic detail and `WWW-Authenticate: Bearer`. Expired access additionally has
  `X-Auth-Reason: access_expired`. Storage/config unavailable is 503; authentication is never bypassed.
- Logout revokes the browser session. CLI disable/enable/role/password/revoke-all changes
  the account version atomically and invalidates every session. Already authorized in-flight
  requests can finish; subsequent authorization attempts see the change.
- `/health`, OPTIONS and existing API docs remain public. `/metrics` remains internal.
- The browser stores access tokens in RAM, restores through the cookie and removes legacy
  localStorage tokens. See [session runbook](../../task/jwt-sessions.md) for configuration,
  migration, CLI, tests and deployment gates.

## AI Assistant (Nghĩa) — dựa theo Elastic Observability AI Assistant, thu gọn cho tài nguyên hiện tại

Hỗ trợ điều tra & đề xuất cách sửa cho một cụm lỗi — dùng **Azure OpenAI** (model `gpt-5-mini`)
với function calling để AI tự tra cứu dữ liệu thật thay vì chỉ trả lời dựa trên 1 đoạn text tĩnh.
Hai endpoint hội thoại bên dưới yêu cầu JWT admin giống các Query API routes; thiếu/sai/hết hạn
token trả 401 trước khi đọc dữ liệu hoặc gọi Azure OpenAI. Riêng `GET /assistant/health`
**không** yêu cầu token (xem bên dưới).

**Vì sao Azure OpenAI, không dùng OpenAI trực tiếp**: VM chạy ở vùng Azure "East Asia" (Hong
Kong). OpenAI chặn request theo IP của vùng này (`unsupported_country_region_territory`) — Hong
Kong không nằm trong danh sách vùng được OpenAI hỗ trợ (cùng nhóm loại trừ với Trung Quốc đại
lục), dù Việt Nam vẫn được hỗ trợ. Azure OpenAI không bị chặn theo cách này: resource được tạo ở
một vùng Azure khác (không phải East Asia — vd. Southeast Asia/East US), hoàn toàn không liên
quan tới vùng của VM gọi đến nó.

### `GET /assistant/clusters/{cluster_id}/conversation`
Cần Bearer JWT admin. Bỏ qua query `episode_id` để đọc hội thoại của cả cụm như trước.
Truyền `episode_id` để đọc riêng hội thoại của đợt hiện tại hoặc đợt đã đóng
thuộc cụm. Trả `messages: []` nếu phạm vi đó chưa có tin nhắn. Trả `404` nếu
cụm hoặc đợt không tồn tại hoặc đợt không thuộc cụm, và `503` nếu kho cần dùng
chưa khả dụng.

Response:
```json
{ "cluster_id": "...", "messages": [ { "role": "user|assistant|tool", "content": "...", "created_at": "..." } ] }
```

Nếu có query `episode_id`, response thêm trường `episode_id` ngang hàng với
`cluster_id`. Hội thoại cũ theo cụm giữ nguyên khóa và không được gán vào một đợt.
Các quản trị viên dùng chung hội thoại trong mỗi đợt. Với câu hỏi mới, máy chủ
lưu `author: { "username": "manhpd", "display_name": "Mạnh" }` từ tài khoản
đã xác thực tại lúc nhận tin. JSON và SSE trả cùng thông tin này. Đổi tên
không thay đổi lịch sử. Tin cũ thiếu `author` hiển thị “Không rõ người gửi”.

### `POST /assistant/clusters/{cluster_id}/conversation/messages`
Gửi 1 tin nhắn, AI có thể tự gọi tool để điều tra thêm trước khi trả lời. Trả về **toàn bộ** hội
thoại đã lưu sau lượt này (không chỉ tin nhắn mới).

- Cần Bearer JWT admin. Request: `{ "message": "..." }`; query `episode_id` tùy chọn như endpoint đọc.
- Response 200: giống response của `GET` ở trên.
- Response 404: cụm hoặc đợt không tồn tại, hoặc đợt không thuộc cụm.
- Response 409: đợt được chỉ định đã đóng hoặc không còn là đợt hiện tại.
- Response 503: thiếu `AZURE_OPENAI_API_KEY`/`AZURE_OPENAI_ENDPOINT`, hoặc kho hội thoại/cụm chưa
  sẵn sàng (`STORAGE_BACKEND=memory`).
- Response 502: lỗi gọi Azure OpenAI (timeout, quota, …) — không làm sập service.

**Streaming (cùng endpoint, chọn theo header `Accept`)**: gửi `Accept: text/event-stream` thì
nhận đúng nội dung đó dưới dạng SSE, đẩy dần từng đoạn chữ ngay khi model sinh ra (thấy chữ đầu
sau 1–2s thay vì đợi hết lượt). **Không gửi header này thì vẫn trả JSON y như trên** — không có
endpoint mới, client cũ không cần đổi gì. Mỗi event là một dòng `data: <JSON>` kết thúc bằng
dòng trống, với đúng một trong các khoá:

| Khoá | Ý nghĩa |
|---|---|
| `delta` | Một đoạn chữ model vừa sinh ra (nối dần lại thành câu trả lời) |
| `tool` | Tên tool AI đang tự tra cứu, để UI hiện "đang tra cứu…" |
| `conversation` | Event **cuối**: toàn bộ hội thoại đã lưu, đúng shape response JSON ở trên |
| `error` | Lỗi xảy ra **sau khi** stream đã bắt đầu — HTTP status lúc đó đã là 200 nên không đổi được nữa (tương đương 502 của nhánh JSON) |

Lỗi xảy ra **trước** khi stream bắt đầu (404 cụm không tồn tại, 503 thiếu cấu hình) vẫn trả HTTP
status thật như nhánh JSON. Nếu stream kết thúc mà chưa có event `conversation` thì lượt chat đã
bị ngắt giữa đường — client phải coi là lỗi, không được ghi hội thoại thiếu vào cache.

Khi có `episode_id`, server chốt khóa hội thoại và khoảng bằng chứng trước khi
gọi model. Một lượt đã bắt đầu vẫn ghi vào đúng khóa đó nếu cụm tái phát hoặc
đợt đóng trong lúc stream. Cả JSON và SSE chỉ nối tin nhắn sau khi model hoàn tất lượt.
Log mẫu và công cụ tìm log chỉ đọc tham chiếu có timestamp trong khoảng đã chốt.
Điểm score chỉ dùng khi cửa sổ log nằm trọn trong khoảng này. Jaeger chỉ nhận trace
ID từ log mẫu và trả span nằm trọn trong đợt. Công cụ liệt kê cụm khác chỉ dùng
trong hội thoại theo cụm. Khi thiếu bằng chứng đã lưu, ngữ cảnh nêu rõ phần thiếu.

### `GET /assistant/health`
Tình trạng AI Assistant cho trang "Trạng thái hệ thống" — **không yêu cầu token** (giống
`/health`, `/ingestion/health`, `/demo/health`: trang status đọc bằng `fetch` thường, không kèm
`Authorization`). Chỉ đọc cấu hình + **kết quả lần gọi Azure OpenAI gần nhất** đã lưu trong bộ
nhớ process — **không** gọi Azure OpenAI thật, vì trang status poll 15s/lần (gọi thật sẽ tốn phí).

**Luôn trả HTTP 200** (khác `/health` của service, có thể trả 503): đây không phải healthcheck
của container mà là một dòng thông tin trên UI — trả 503 sẽ khiến UI chỉ hiện "HTTP 503" thay vì
lý do thật trong `status`.

```json
{ "status": "ok", "service": "ai-assistant", "model": "gpt-5-mini", "last_call_at": "..." }
```

Các giá trị `status` khác: `"kho hội thoại chưa sẵn sàng"` (`STORAGE_BACKEND=memory`/OpenSearch
chưa lên), `"chưa cấu hình"` (thiếu `AZURE_OPENAI_API_KEY`/`AZURE_OPENAI_ENDPOINT`), và
`"lỗi gọi gần nhất: <TênLỗi>"` (vd. hết quota, bị chặn vùng) — chỉ `"ok"` được UI coi là bình thường.

Dữ liệu lưu theo [`assistant-conversation-schema.json`](./assistant-conversation-schema.json),
index `assistant-conversations` (env `ASSISTANT_CONVERSATIONS_INDEX`).

**Tool AI có thể tự gọi** (chỉ đọc, xem `query-api/src/assistant/tools.py`): `get_cluster_history`
(xu hướng score của cụm đang hỏi), `search_related_logs` (log khác liên quan, mặc định 24h gần
nhất), `list_active_clusters` (cụm khác đang bất thường cùng lúc — kiểm tra lan sang service
khác). Giới hạn `ASSISTANT_MAX_TOOL_ROUNDS` vòng gọi tool/lượt chat (mặc định 2) để bảo vệ chi
phí Azure OpenAI và độ trễ.

**Giới hạn ngữ cảnh gửi đi**: mỗi lượt hỏi tiếp gửi lại lịch sử hội thoại làm ngữ cảnh, nên chi
phí token tăng dần theo độ dài hội thoại. `ASSISTANT_MAX_HISTORY_MESSAGES` (mặc định 20) chặn số
message cũ được gửi lại — hội thoại vẫn **lưu đầy đủ**, chỉ phần gửi lên model bị cắt (và luôn
cắt về đầu một lượt `user` để không để lại message `tool` mồ côi làm API trả 400).

**Retention**: `ASSISTANT_RETENTION_DAYS` (mặc định 30) xoá hội thoại không được hỏi tiếp quá số
ngày này, theo `updated_at` riêng của từng hội thoại cụm hoặc đợt. Job nền chạy mỗi `ASSISTANT_RETENTION_INTERVAL_SECONDS` giây (mặc
định 86400); đặt `0` để tắt và chạy bằng cron ngoài:
`python -m query-api.src.assistant.retention`.

**Theo dõi chi phí/độ trễ**: qua Langfuse (`LANGFUSE_PUBLIC_KEY`/`LANGFUSE_SECRET_KEY`, miền
`https://jp.cloud.langfuse.com`) — tự động, không cần đổi code gọi Azure OpenAI (dùng wrapper
`langfuse.openai.OpenAI` trỏ `base_url` vào `<endpoint>/openai/v1/`). Để trống 2 key thì assistant
vẫn chạy bình thường, chỉ không gửi trace.

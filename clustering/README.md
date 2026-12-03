# clustering — Nam

"Bộ não" phát hiện bất thường: nhóm lỗi tương tự, tính anomaly score, phát alert khi vượt ngưỡng.

Issue #98, phần 03a: [generator timeline synthetic và hợp đồng bàn giao 03b](evaluation/README.md).
Bộ mới chưa thay thế benchmark đã công bố; replay/sweep và kết luận tham số thuộc phần 03b.

## Trách nhiệm

- [x] Hoàn thiện thuật toán nhóm lỗi trong `src/clustering.py` (chuẩn hoá giá trị động và hoa/thường)
- [x] Hoàn thiện cách tính baseline tần suất + anomaly score trong `src/anomaly_score.py`
- [x] Cấu hình `ANOMALY_THRESHOLD` và `ALERT_WEBHOOK_URL` cho `src/alert.py` — đã test gửi alert thật (xem "Evidence sở hữu")
- [x] Phối hợp với Mạnh: dùng `/simulate-error` để tạo các giai đoạn bất thường có kiểm soát, rồi điền vào `evaluation/labeled_incidents.json`
- [x] Chạy `evaluation/precision_recall.py` trên dữ liệu fault injection mới (kết quả bên dưới)

## Hợp đồng đang tuân theo

- Input: đọc log đã lưu từ Ingestion (Minh)
- Output: ghi `ClusterRecord` theo [`cluster-record.schema.json`](../docs/architect/contracts/cluster-record.schema.json), Nghĩa đọc để phục vụ Incident View

## Evidence sở hữu

- **Labeled incidents**: `evaluation/labeled_incidents.json` — đồng bộ bộ 10 incident của [run 23/10/2026](evaluation/runs/20261023T164049Z/labels.json), gồm hai platform và năm fault. Nhãn suy ra từ tham số fault injection, đang chờ nhóm review; không phải nhãn production đã được xác nhận độc lập.
- **Precision/recall**: `evaluation/precision_recall.py` — đo trên labeled incidents ở trên
- **Alert webhook (gửi thật)**: `ALERT_WEBHOOK_URL` trỏ sang một Custom Webhook trên Make.com,
  nối tiếp sang Gmail — đã test và **nhận được email thật** khi một cụm vượt
  `ANOMALY_THRESHOLD` (`check_and_alert()` trong `src/alert.py` chỉ đặt `status="alerted"` sau
  khi webhook trả 2xx; thất bại thì giữ `"anomalous"` để chu kỳ sau tự gửi lại — không có log
  "thành công" riêng, im lặng là đúng). Cooldown `ALERT_COOLDOWN_SECONDS` (mặc định 600s) tránh
  báo lại cùng một cụm liên tục.
  Payload có `trace_id` đại diện của cụm (phần tử đầu `trace_ids`, xem
  [`api-contract.md`](../docs/architect/contracts/api-contract.md) mục "Alert") để email ghép
  được link mở thẳng trace đó trên Jaeger, không chỉ báo số liệu khô. Chi tiết quy trình nhận
  alert/xử lý: [`../docs/task/runbook.md`](../docs/task/runbook.md) mục "Khi nhận được Alert".

## Chạy module

Chạy từ thư mục gốc repository, cần OpenSearch của ingestion hoạt động trước:

```powershell
pip install -r clustering/requirements.txt
python -B -m clustering.src.worker --once
python -B -m clustering.src.worker
```

Dùng `--window-to <ISO8601>` để xử lý một cửa sổ cụ thể.

Cấu hình kết nối dùng chung qua `ingestion.src.storage.build_store()`:
`OPENSEARCH_URL` (http://localhost:9200), `OPENSEARCH_USER`, `OPENSEARCH_PASSWORD`,
`OPENSEARCH_VERIFY_CERTS` (false), `OPENSEARCH_TIMEOUT` (10), `LOG_INDEX` (logs).
Worker yêu cầu `STORAGE_BACKEND=opensearch` (mặc định).
Cấu hình clustering: `CLUSTER_INDEX` (clusters), `WINDOW_SECONDS` (60),
`HISTORY_WINDOWS` (30), `INGESTION_LAG_SECONDS` (10), `ANOMALY_THRESHOLD` (3.0 trong Compose
và `.env.example`; fallback của API Python khi không đặt env vẫn là 2.0),
`ALERT_WEBHOOK_URL`, `ALERT_WEB_BASE_URL` (địa chỉ web công khai, ví dụ `https://example.com`)
và `ALERT_COOLDOWN_SECONDS` (600). Alert chứa signature và `incident_url` dẫn đến trang
chi tiết cụm; `incident_url` là null khi chưa cấu hình địa chỉ web. Worker bỏ qua các
incident đang được tiếp nhận (`acknowledged`); khi đã resolve, cảnh báo được xét lại
theo ngưỡng và cooldown. Nếu đọc incident gặp `StorageError`, ghi cảnh báo và vẫn
gửi alert theo ngưỡng/cooldown (fail-open); không ghi chi tiết lỗi có thể chứa secret.
Các lỗi khác vẫn được phát ra để không che lỗi lập trình. Lỗi đọc incident không
ngăn worker ghi cluster, history và heartbeat khi các thao tác còn lại thành công.

Worker chạy retention của `cluster-history` sau chu kỳ live đầu tiên, sau đó
không quá một lần mỗi giờ trong cùng process. `RETENTION_DAYS` (mặc định 30,
tối thiểu 1) là số ngày giữ theo `recorded_at`; điểm đúng tại cutoff được giữ.
Replay với `--window-to` không chạy retention. Xóa là đồng bộ với worker, có thể
kéo dài khoảng cách giữa các chu kỳ; lỗi hoặc xóa không hoàn tất được ghi log và
thử lại sau một giờ. Dữ liệu có thể được giữ lâu hơn khi worker dừng hoặc lỗi;
history cũng được dùng để nhận biết incident tái phát nên dữ liệu cũ bị xóa có
thể làm giảm khả năng nhận biết các đợt tái phát trước đó.

Chỉ nhóm ERROR/FATAL theo service và message chuẩn hoá. Baseline dùng các cửa sổ
trước đó, bao gồm cửa sổ không có lỗi. Cần đủ dữ liệu lịch sử để tránh cold-start.
Đầu ra lưu đúng ClusterRecord vào index clusters, giữ log_ids và trace_ids.
Mỗi cụm lưu cửa sổ quan sát mới nhất. Worker chạy một instance, không tự chạy bù
khi dừng lâu; cooldown alert lưu bền vững trong OpenSearch ở index
`<CLUSTER_INDEX>-alert-state` (mặc định `clusters-alert-state`). Worker tự tạo
index này; tài khoản OpenSearch cần quyền tạo, đọc và ghi index.

Cooldown dùng thời điểm epoch sau khi webhook trả 2xx, được đọc bằng realtime
multi-get và ghi bằng bulk để tránh một request cho mỗi cluster. Restart worker
vẫn giữ cooldown; webhook lỗi hoặc thiếu URL không bắt đầu cooldown. Lỗi đọc/ghi
trạng thái được báo ra, không âm thầm chuyển sang RAM. Cần đồng bộ giờ máy worker.
API gọi trực tiếp `check_and_alert(..., store=store)` dùng cùng cơ chế; bỏ `store`
chỉ giữ chế độ RAM tương thích cho caller cũ và test.

Chạy một worker tại một thời điểm. Cooldown không phải khóa phân tán cho nhiều
worker. Webhook và OpenSearch không có transaction chung: nếu process dừng sau
khi webhook nhận nhưng trước khi ghi cooldown, lần chạy sau có thể gửi lại.

Unit test không cần OpenSearch hay webhook thật:

```powershell
python -m pytest clustering/tests -q
```

Query API có thể dùng `OpenSearchStore.list_clusters(status=None, since=None,
limit=100, offset=0)` và `get_cluster(cluster_id)`. Danh sách sắp theo `last_seen`
giảm dần; `since` lọc `last_seen >= since`. ID không tồn tại trả về `None`.
Dùng `store.log_store.get_logs(record['log_ids'])` để lấy log cho Incident View.

## Đánh giá

### Đợt dữ liệu mới ngày 23/10/2026

Đã gọi demo-app từ source hiện tại tại commit
`462989449e0b0abf6d0c38ccb541ea2efa055f12`, qua ingestion vào OpenSearch,
rồi replay `pipeline.analyze` và chạy `evaluation/precision_recall.py`.
Đây là lần tạo dữ liệu mới, không dùng lại log hay predictions ngày 20/10.

| Phương án | Precision | Recall | TP | FP | FN |
|---|---:|---:|---:|---:|---:|
| Rule-only | 1,000 (100%) | 1,000 (100%) | 10 | 0 | 0 |
| Rule + ML | 1,000 (100%) | 1,000 (100%) | 10 | 0 | 0 |

Nguồn: index `pr-fresh-logs`, 90 ERROR được xác nhận lưu đủ so với 90 request
fault injection. Hai platform `web`/`mobile-api`, mỗi platform chạy năm fault
`value`, `connection`, `runtime`, `timeout`, `downstream`; HTTP status được kiểm
tra theo từng fault. Nhãn có 10 incident dựa trên tham số injection, cần nhóm
review; đây là log thật từ demo local, không phải dữ liệu production.

Cấu hình: cửa sổ 30 giây, hai cửa sổ baseline, threshold 2,0. Mỗi tổ hợp
service/fault có 1 lỗi/cửa sổ baseline, 6 lỗi trong burst, 1 lỗi khi phục hồi.
Đo trên cả cửa sổ burst và phục hồi; mỗi phương án có 20 ClusterRecord,
10 anomalous và 10 normal. Script chỉ tính anomalous/alerted mặc định;
không gửi webhook và không đo alert delivery. ML dùng state mới, giữ giữa hai
cửa sổ đánh giá, similarity 0,9, margin 0,05, max templates 2.000.
Runtime image local `log-clustering-benchmark:local` (Python 3.13.17,
scikit-learn 1.7.2), source hiện tại được mount vào container.

Bằng chứng: [runs/20261023T164049Z](evaluation/runs/20261023T164049Z/), gồm
`logs.json`, `requests.json`, `labels.json`, `config.json`, `ml-state.json`,
`predictions-rule.json`, `predictions-ml.json` và hai file `metrics-*.json`.
Thời gian trong file dùng UTC; run ID là thời điểm bắt đầu baseline.
Để tính lại metrics từ thư mục gốc, sau khi cài requirements:

```powershell
python -B -m clustering.evaluation.precision_recall --predictions clustering/evaluation/runs/20261023T164049Z/predictions-rule.json
python -B -m clustering.evaluation.precision_recall --predictions clustering/evaluation/runs/20261023T164049Z/predictions-ml.json
```

Đã chạy lại hai lệnh trên ngày 13/11/2026 với nhãn mặc định và tái tạo đúng
precision=1,0, recall=1,0, TP=10, FP=0, FN=0 cho cả hai phương án.
Đây là tính lại từ predictions đã lưu, không phải một đợt fault injection mới.
Chi tiết kiểm tra: [evaluation/REPRODUCIBILITY.md](evaluation/REPRODUCIBILITY.md).

Harness tạo dữ liệu: `evaluation/fresh_run.py`, chạy trong mạng Docker có
`opensearch`, `pr-eval-ingestion:8000`, `pr-eval-demo:8001`; ingestion phải dùng
`LOG_INDEX=pr-fresh-logs`. Harness kiểm tra HTTP, giới hạn thời gian mỗi cửa sổ,
độ đầy đủ của log rồi xuất nhãn/predictions vào thư mục run mới.

Kết quả xác nhận phát hiện burst có kiểm soát; mẫu nhỏ, message cố định và chỉ
một cửa sổ phục hồi nên chưa đủ kết luận chất lượng production hoặc ML tốt hơn
rule-only. Không so trực tiếp với kết quả 92% của project/bộ dữ liệu khác.

Chạy từ thư mục gốc repository:

```powershell
python -B -m clustering.evaluation.precision_recall --predictions <predictions.json>
```

Thêm `--alerted-only` để chỉ đo alert đã gửi. Mặc định đo các cụm anomalous và alerted.
Ghép một-một theo service/signature và khoảng thời gian; dự đoán lặp tính là false positive.
Nhãn được chuẩn hoá theo cùng quy tắc với log đầu vào.
Thay đổi chuẩn hoá hoa/thường làm đổi ID các cụm cũ có chữ hoa; cần tạo lại dữ liệu
cụm và file predictions trước khi so sánh với lần chạy mới.

## ML augment

Worker đã tích hợp TF-IDF character n-gram + cosine để ghép thêm template gần
nhau trong cùng service. Rule-based vẫn chạy trước và là fallback khi thiếu thư
viện, lỗi state/inference hoặc vượt ngân sách template. Không dùng DL trong bước này.

```powershell
pip install -r clustering/requirements-ml.txt
$env:ML_AUGMENT_ENABLED = "true"
python -B -m clustering.src.worker --once
```

`ML_AUGMENT_ENABLED` mặc định `true`; đặt `false` để chạy hoàn toàn rule-based.
Khi tắt ML, đặt đồng thời `ANOMALY_THRESHOLD=1.5`: rule-only ở ngưỡng 3.0 không
phát hiện incident nào trên replay seed 98. Xem giới hạn phép đo trong [BENCHMARK.md](BENCHMARK.md).
Nếu chỉ cài requirements cơ bản và thiếu scikit-learn, worker cảnh báo rồi dùng rule.
API `analyze()` chỉ augment khi được truyền `augmenter`.

Cấu hình: `ML_SIMILARITY_THRESHOLD=0.9`, `ML_SIMILARITY_MARGIN=0.05`,
`ML_MAX_TEMPLATES=2000`, `ML_STATE_PATH=clustering/data/ml_templates.json`.
Ngưỡng là giá trị khởi đầu, chưa hiệu chỉnh trên log thật. Mỗi service dùng tối đa
20.000 đặc trưng sparse, so từng template với các đại diện, không tạo ma trận
similarity toàn bộ log. Đã có [benchmark sơ bộ và so sánh rule-only](BENCHMARK.md)
trong container giới hạn 2 CPU/4 GiB; chưa nghiệm thu trên VM riêng.

File state lưu ánh xạ template sang signature đại diện để ID ổn định sau restart.
Chỉ một worker được ghi file này; giữ file trên volume bền vững và không commit
vì chứa template log. Cùng ánh xạ được áp dụng cho lịch sử và hiện tại trước khi
tính baseline. Khi đổi policy, dùng state mới và xây lại baseline; bật/tắt ML có
thể đổi cách gom cụm và ID. File state hỏng không bị ghi đè tự động.

ML chỉ ghép khi similarity vượt ngưỡng và cách ứng viên thứ hai đủ xa. Exception
type hoặc status/code mâu thuẫn trong message gốc sẽ chặn việc ghép thêm. Các nhóm
đã được rule gộp sẵn vẫn giữ nguyên; ML không tách lại nhóm đó. Template mới không
có message đại diện trong khoảng dữ liệu hiện tại sẽ giữ thành nhóm riêng.

## History and alert digests

Worker appends one `ClusterHistoryPoint` per cluster per cycle to `HISTORY_INDEX`
(default `cluster-history`). `recorded_at` is the cycle's `window_to`, and status
is saved after alert delivery. History is append-only; manually replaying the same
window appends another point. The existing Dashboard sparkline appears after two points.

Worker sends at most one webhook request per cycle. The payload includes `alerts`
(array of the existing alert fields), `count`, `window_to`, `subject`, and `message`
(plain text covering every pending cluster). Legacy top-level alert fields describe
only the first cluster. Cooldown is still per cluster; failed delivery starts no cooldown.

For the existing Make.com ? Gmail scenario, redetermine the webhook data structure
with a digest sample, map Gmail Subject to `subject` and plain-text Body to `message`.
Connect the webhook directly to one Gmail send action; do not iterate `alerts` into
separate emails. This external scenario must be updated to display the entire digest.

### ML fallback observability

Each worker cycle logs `Clustering ML status` as `active`, `fallback`, or
`disabled`, together with `window_to`. Fallback also logs a warning and uses
rule groups for that cycle; a later successful cycle reports `active` again.
Monitor fallback warnings in your log system. This does not change the anomaly
threshold automatically; follow the rule-only guidance in BENCHMARK.md.

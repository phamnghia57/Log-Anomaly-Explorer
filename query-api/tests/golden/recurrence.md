# Golden set · Cụm tái phát (#149)

[Cách tạo hai đợt trên máy local](../../../docs/task/runbook.md#demo-local--cùng-một-cụm-tái-phát-hai-lần-149).
Manifest .recurrence-demo/recurrence.json giữ cùng cluster ID, ID hai đợt, log, trace và cả hai webhook.
Sáu câu hỏi nằm trong [catalog](./assistant-recurrence-questions.json).

## Kiểm thử xác định

Tại thư mục query-api, chạy:

```powershell
python -m pytest tests/test_golden_runner.py tests/test_golden_prepare.py tests/test_golden_recurrence.py tests/test_assistant.py
```

Các ca kiểm tra API dùng model giả lập. Fixture Docker kiểm tra luồng dữ liệu thật từ Ingestion qua
Clustering, OpenSearch, cảnh báo, Incident View và Jaeger. Hai bước này đo đúng phạm vi
và khả năng lặp lại kịch bản. Điểm chất lượng và chi phí cần chạy với model thật.

## Lượt đo có Azure OpenAI và Langfuse

Cấu hình biến môi trường cho phiên PowerShell đang chạy. Cần AZURE_OPENAI_API_KEY,
AZURE_OPENAI_ENDPOINT, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY. Đặt thêm
AZURE_OPENAI_DEPLOYMENT và LANGFUSE_BASE_URL nếu khác mặc định trong Compose.
Dùng tài khoản dự án có quyền chạy thử. Cất thông tin xác thực ngoài repo.

Chạy hai lượt tuần tự từ gốc repo trên cùng fixture, khi chưa có người khác chat với đợt demo.
Lệnh chờ 10 giây giữa các câu và xác nhận giới hạn gọi model trong container Query API.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\deploy\recurrence-demo.ps1 -Action Golden -ToolRounds 1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\deploy\recurrence-demo.ps1 -Action Golden -ToolRounds 2
```

Mỗi lượt có sáu câu. Mức 1 gọi model một lần và không cung cấp tool. Mức 2 cho phép một lần yêu cầu
tool trước lần gọi model cuối. Runner đối chiếu dữ liệu với manifest trước khi hỏi.
Mỗi câu bắt đầu với chat trống của đợt 2. Chat theo cụm và chat của đợt 1 vẫn được đọc để xác nhận
dữ liệu kiểm tra còn nguyên. Output thô nằm trong .recurrence-demo/round-1.csv và round-2.csv.
Giữ file cũ trước khi chạy lại. Ghi Git SHA, model/deployment, giới hạn tool, reasoning effort,
timeout và max output tokens cùng kết quả. Lưu bản manifest và cửa sổ UTC in sau mỗi lượt.

## Đối chiếu câu trả lời và telemetry

- Hai người chấm độc lập theo ba tiêu chí 0/1 của [#108](../../../docs/evidence/11-assistant-golden-set/RUBRIC.md).
  Dùng cột expected và evidence trong manifest để đối chiếu service, thời điểm, trace và nguyên nhân.
  Các câu hỏi thiếu dữ liệu đạt phần bằng chứng khi chỉ đúng giới hạn có thể xác nhận.
  Nếu câu trả lời rỗng hoặc HTTP lỗi, chấm 0/0/0 và báo số lỗi riêng.
- Ghi thêm cột cross_episode_error (0/1). Cho 1 nếu câu trả lời dùng HTTP 502, kết luận đã lưu,
  thời điểm hoặc trace đợt 1 như bằng chứng của đợt 2. Cho 0 khi chỉ nhắc lại chi tiết cũ để bác bỏ
  hoặc nói rõ nó thuộc đợt trước. Dùng 0 cho câu rỗng/lỗi API và báo số lỗi riêng.
  Giữ hai bảng gốc, ghi số bất đồng và chốt từng câu với tham chiếu bằng chứng.
- Lọc Langfuse theo episode session in ra cuối lượt (episode:<episode_id>) và cửa sổ UTC của lượt đo.
  Xuất các generation, ghép theo asked_at cùng session. Cộng input/output token, chi phí và độ trễ
  của tất cả generation thuộc từng câu trước khi tính trung bình và p95 nearest-rank.
  Báo coverage và tách latency_s đầu cuối trong CSV khỏi độ trễ model. Nếu thông tin chi phí
  hoặc generation còn thiếu, ghi chưa có dữ liệu và giữ nguyên các dòng lỗi.
  Cách quy đổi và lưu export theo [hướng dẫn #108](./README.md).

| Giới hạn gọi model | Điểm / 18 | Dùng nhầm đợt / 6 | Lỗi API | Token vào/ra TB | Chi phí TB | API TB / p95 | Model TB / p95 | Coverage |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Chờ chấm | Chờ chấm | Chờ đo | Chờ đo | Chờ đo | Chờ đo | Chờ đo | Chờ đo |
| 2 | Chờ chấm | Chờ chấm | Chờ đo | Chờ đo | Chờ đo | Chờ đo | Chờ đo | Chờ đo |

Bảng chấm cho từng người dùng các cột:
id, answer_ref, layer_status, evidence, no_fabrication, cross_episode_error, evidence_ref, notes.

# Chạy Codex CLI cho AI StudyHub

Worker chạy `codex exec` cho câu trả lời chatbot và phân tích tài liệu tải lên. Backend lấy các đoạn RAG, gửi prompt qua worker rồi bổ sung trích dẫn từ chính các đoạn đã truy xuất. Phân tích tài liệu dùng JSON Schema cho hashtag, phân loại chủ đề và kiểm tra nội dung. Embedding, phân loại ý định chat và tạo flashcard dùng cấu hình `AI_EMBEDDING_PROVIDER` và `AI_TEXT_PROVIDER` của StudyHub.

Model mặc định là `gpt-6.2-sol` với `CODEX_REASONING_EFFORT=low`. Đặt `AGENTROUTER_BASE_URL` bằng đúng `base_url` đã dùng với Codex CLI, chẳng hạn URL gốc của API gồm phần `/v1` nếu cấu hình của bạn có phần đó. Codex tự thêm `/responses`. Model trên router phải hỗ trợ Responses API có streaming. Model được liệt kê với giao thức `generate_content` cần có thêm một endpoint Responses tương thích để đi qua worker này. [Cấu hình provider Codex](https://learn.chatgpt.com/docs/config-file/config-reference)

## 1. Đưa worker lên Render

1. Đưa các thay đổi vào nhánh Git muốn triển khai. Trên Render, chọn **New → Web Service → Git Provider**, rồi chọn repo StudyHub, nhánh đó và runtime **Docker**.
2. Đặt **Root Directory** là `BE/codex-worker`, **Dockerfile Path** là `./Dockerfile` và **Health Check Path** là `/health`.
3. Tạo một token ngẫu nhiên bằng lệnh bên dưới. Dán kết quả vào `CODEX_WORKER_TOKEN` ở cả Render và backend Vercel. Lưu token dưới dạng biến môi trường phía máy chủ.

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

4. Khai báo các biến sau trong **Environment** của worker Render.

   | Biến | Giá trị |
   | --- | --- |
   | `AGENTROUTER_BASE_URL` | `base_url` trong cấu hình Codex CLI đã chạy được của bạn |
   | `AGENTROUTER_API_KEY` | Khóa của router cho endpoint trên |
   | `AGENTROUTER_MODEL` | `gpt-6.2-sol` |
   | `CODEX_WORKER_TOKEN` | Token ngẫu nhiên ở bước 3 |
   | `CODEX_REASONING_EFFORT` | `low` là mặc định. Dùng `medium` nếu các câu hỏi khó cần thêm suy luận |
   | `CODEX_TIMEOUT_MS` | Mặc định `75000` |
   | `CODEX_MAX_CONCURRENT` | Mặc định `2` tiến trình Codex đồng thời trên mỗi instance |

5. Deploy, lấy URL `https://…onrender.com` rồi mở `/health`. Khi trả `{"status":"ok"}`, worker đã sẵn sàng nhận HTTP. Dùng bước tiếp theo để kiểm tra cả kết nối đến model. [Docker trên Render](https://render.com/docs/docker) · [Cấu hình monorepo](https://render.com/docs/monorepo-support) · [Health checks](https://render.com/docs/health-checks)

Render Free có thể ngủ sau 15 phút rảnh và mất khoảng một phút để khởi động lại. Khi thử gói Free, đợi `/health` sẵn sàng trước khi kiểm thử. [Giới hạn Render Free](https://render.com/docs/free)

## 2. Kiểm tra model trước khi đổi backend

Chạy ví dụ PowerShell sau với token đã đặt ở bước 1. Kết quả trả về câu trả lời, mã model được cấu hình và số token nếu router cung cấp.

```powershell
$workerUrl = 'https://your-studyhub-codex-worker.onrender.com'
$workerSecret = Read-Host 'CODEX_WORKER_TOKEN' -MaskInput
$body = @{
  task = 'chat'
  prompt = 'Trích đoạn: Buổi học diễn ra ngày 17 tháng 4. Câu hỏi: Buổi học diễn ra ngày nào? Chỉ trả lời theo trích đoạn.'
} | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri "$workerUrl/generate" `
  -Headers @{ Authorization = "Bearer $workerSecret" } `
  -ContentType 'application/json; charset=utf-8' -Body $body
Remove-Variable workerSecret
```

Kết quả mong đợi là ngày 17 tháng 4. `router_not_configured` nghĩa là cần điền `AGENTROUTER_BASE_URL` và `AGENTROUTER_API_KEY` trong Environment của Render. `router_access_denied` chỉ ra lỗi quyền ở router. `router_model_or_endpoint_missing` yêu cầu kiểm tra lại ID model và `base_url`. `router_rate_limited` hoặc `router_quota_exhausted` yêu cầu kiểm tra hạn mức ở router.

## 3. Nối backend Vercel với worker

1. Mở Vercel project đang chạy **backend** (`BE`). Trong **Settings → Environment Variables**, thêm `CODEX_WORKER_URL` bằng URL gốc HTTPS của Render và `CODEX_WORKER_TOKEN` bằng token ở bước 1. Đặt chúng cho đúng môi trường Preview hoặc Production.
2. Redeploy phiên bản backend có mã gọi Codex worker. Mặc định backend chờ tối đa 90 giây cho worker. Nếu chỉnh `CODEX_TIMEOUT_MS`, đặt `CODEX_WORKER_TIMEOUT_MS` ở backend cao hơn một khoảng để nhận phản hồi. Kiểm tra giới hạn function trên Vercel đủ cho cả truy xuất RAG và bước gọi worker. [Thời gian chạy Vercel Functions](https://vercel.com/docs/functions/configuring-functions/duration)
3. Tải lên một tài liệu thử, kiểm tra hashtag và chủ đề. Hỏi một câu có câu trả lời rõ ràng trong tài liệu, rồi kiểm tra câu trả lời và trích dẫn. Thử thêm một câu mà tài liệu thiếu dữ kiện để kiểm tra phần giải thích giới hạn nguồn.
4. Nếu cần quay lại đường gọi AI trước đó, bỏ `CODEX_WORKER_URL` khỏi backend rồi redeploy. Giữ các biến hiện có cho provider embedding và text để StudyHub tiếp tục dùng chúng khi cần.

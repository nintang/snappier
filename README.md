# Snappier

Record, automate, and replay browser workflows, snappier than Zapier.

Snappier lets you:
- Capture a browser screen recording (or upload one).
- Generate an **AI Action Summary** from the recording.
- Generate an **executable workflow graph** backed by Composio toolkits.
- Run the workflow via the Workflow SDK (server-side orchestration), with logs + step status.

## Product Flow (Local)
1. Open `http://localhost:3000/start` and capture a recording (screen share prompt) or upload a file.
2. After upload completes you land on `Recording Complete`, then open the studio at `/studio/:processId`.
3. In the studio, use **AI Action Summary** (timeline of inferred steps) and **Generated Workflow** (click `Generate Flow`, connect required apps, then run).

## Tech Stack
- Next.js 15 / React 19
- Auth: Clerk
- AI: Vercel AI SDK + AI Gateway (`AI_GATEWAY_API_KEY`)
- Integrations: Composio (toolkit discovery + OAuth connection + tool router)
- Storage: Cloudflare R2 (direct video uploads) with a local `.process-store/` fallback for JSON/runs
- Orchestration: `workflow` SDK (`workflow/next`, `workflow/api`)
- Tests: Vitest

## Local Development
### Prereqs
- Node.js 18+ (20+ recommended)

### Install
```bash
npm install
```

### Environment Variables
Create `.env.local` (values omitted here).

Required for the app UI:
- `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`
- `CLERK_SECRET_KEY`
- `NEXT_PUBLIC_CLERK_SIGN_IN_URL` (typically `/sign-in`)
- `NEXT_PUBLIC_CLERK_SIGN_UP_URL` (typically `/sign-up`)
- `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL` (typically `/start`)
- `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL` (typically `/start`)

Required for workflow generation/execution:
- `COMPOSIO_API_KEY`
- `AI_GATEWAY_API_KEY`

Required for in-browser recording + direct upload (Dashboard uses signed R2 uploads):
- `R2_ACCOUNT_ID`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_BUCKET_NAME`

Optional (video analysis):
- `GEMINI_API_KEY`
- `GEMINI_VIDEO_MODEL` (defaults to a video-capable Gemini model; override as needed)

### Run
```bash
npm run dev
```

App URL: `http://localhost:3000`

### Storage Notes
- Process metadata + runs are stored via `lib/storage-backend.ts`.
- If R2 is configured, the app stores data in R2.
- Otherwise it falls back to a local folder: `.process-store/`.
- The `/api/process/upload-url` endpoint requires R2; without it, the dashboard’s in-browser recording upload path will return `503`.

## Key Routes
- `GET /start`: dashboard (record/upload, recent runs)
- `GET /connections`: connect Composio toolkits
- `GET /studio/:processId`: studio (summary, generated workflow, run)
- `GET /runs`: run history

## Tests
```bash
npm test
```

Note: if `COMPOSIO_API_KEY` is not set, some tests may log Composio SDK warnings while still passing.

## Gemini Video Understanding Demo
1. Add `GEMINI_API_KEY=...` to `.env.local`.
2. Run the app and open `http://localhost:3000/video-understanding-demo`.
3. Upload a short screen recording and click **Analyze Video**.
4. (Optional) Set `GEMINI_VIDEO_MODEL=...` to override the default model.

This demo uses the Gemini File API upload + analysis and returns structured step output:
`{ title, intent, ui_action, target, evidence, start_timestamp, end_timestamp, confidence, page_url }`.

The same analyzer is used by the main ingestion flow (`POST /api/process/complete`) when a video is available.

# Snappier

Record, automate, and replay browser workflows — snappier than Zapier.

## What this does
1. Click the extension icon.
2. It opens `record.html` in an extension tab with `?tabId=...`.
3. Click **Start process**.
4. The extension sends process data to Next.js (`POST /api/process`).
5. It opens a new tab at `/process-completed?processId=...`.
6. The Next.js page reads and displays that data.

## Run Next.js app
```bash
npm install
npm run dev
```

App URL: `http://localhost:3000`

## Gemini video understanding demo
1. Add `GEMINI_API_KEY=...` to `.env.local`.
2. Run the app and open `http://localhost:3000/video-understanding-demo`.
3. Upload a short Chrome recording and click **Analyze Video**.
4. (Optional) Set `GEMINI_VIDEO_MODEL=gemini-3-pro-preview` or another video-capable model.

This demo uses Gemini File API upload + analysis and returns structured step output:
`{ title, intent, ui_action, target, evidence, start_timestamp, end_timestamp, confidence, page_url }`.

The same Gemini analyzer is also used by the main recording ingestion path (`POST /api/process/complete`), so uploaded recordings in the app are summarized from video directly (without requiring extension event traces).

## Load extension in Chrome
1. Go to `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Choose the `chrome-extension` directory

## Data passing strategy
- The extension page (`record.html`) does a `fetch` to `http://localhost:3000/api/process`.
- Next.js returns a `processId`.
- The extension opens `http://localhost:3000/process-completed?processId=<id>`.
- The page resolves the id and shows the payload.

This keeps detailed payload out of query strings and gives you a clear place to validate/auth in production.

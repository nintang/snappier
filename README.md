# Snappier

Record, automate, and replay browser workflows — snappier than Zapier.

## Run Next.js app
```bash
npm install
npm run dev
```

App URL: `http://localhost:3000`

## Gemini video understanding demo
1. Add `GEMINI_API_KEY=...` to `.env.local`.
2. Run the app and open `http://localhost:3000/video-understanding-demo`.
3. Upload a short screen recording and click **Analyze Video**.
4. (Optional) Set `GEMINI_VIDEO_MODEL=gemini-3-pro-preview` or another video-capable model.

This demo uses Gemini File API upload + analysis and returns structured step output:
`{ title, intent, ui_action, target, evidence, start_timestamp, end_timestamp, confidence, page_url }`.

The same Gemini analyzer is also used by the main recording ingestion path (`POST /api/process/complete`), so uploaded recordings are summarized from video directly.

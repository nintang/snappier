# Video Timestamps & Transcription – Fault Analysis & Fixes

## Executive Summary

| Issue | Root Cause | Status |
|-------|------------|--------|
| **Video timestamps don't work** | 1) `videoOffsetMs` wrongly applied to AI steps (which are already video-relative)<br>2) Timestamps only exist after running Gemini analysis; no steps = no timestamps | Fixable |
| **Audio transcription doesn't work** | Whisper was never implemented; `patchProcessTranscript` exists but is never called | **Implemented** (see section 2) |

---

## 1. Video Timestamps

### Flow

```
buildWorkflowSteps(payload)  →  buildRecordingTimestamps(steps, maxEntries, videoOffsetMs)  →  RecordingPanel
```

- **RecordingPanel** (`components/studio/RecordingPanel.tsx`): Receives `timestamps`, syncs with `video.currentTime`, highlights active step, allows `jumpTo(seconds)`.
- **Timestamps** come from `buildRecordingTimestamps` in `lib/process-presenter.ts`.
- **Steps** come from `buildWorkflowSteps(payload)` with priority: `aiSteps` > `semanticActions` > `activities`.

### Fault 1: Wrong `videoOffsetMs` for AI Steps

**Location:** `lib/process-presenter.ts` → `buildRecordingTimestamps()`

**Problem:** `videoOffsetMs` is subtracted from **all** steps:

```ts
const startMs = Math.max(0, Math.trunc(step.startMs) - offset);
```

- **Trace/semantic/activity steps:** `startMs` is session-relative (elapsed from recording start). Applying `videoOffsetMs` converts to video-relative time. ✅
- **AI steps (Gemini):** `startMs` is already video-relative (seconds into the video). Subtracting `videoOffsetMs` is incorrect and shifts timestamps. ❌

**Example:** `videoOffsetMs = 5000`, Gemini step at 10s → computed `startMs = 5000` → seek shows 5s instead of 10s.

**Fix:** Only apply `videoOffsetMs` when the step is trace-based, not when it comes from AI:

```ts
// In buildRecordingTimestamps:
const isVideoRelative = step.source === "ai" || step.source === "generated";
const effectiveStartMs = isVideoRelative
  ? Math.max(0, Math.trunc(step.startMs))
  : Math.max(0, Math.trunc(step.startMs) - offset);
```

(Same logic for `endMs` and `nextStartMs`.)

### Fault 2: No Steps Until Analysis Runs

**Problem:** For browser-only recordings (no Chrome extension trace):

- No `activities`, no `semanticActions`.
- Steps only appear after Gemini analysis populates `aiSteps`.
- If the user skips “Process Recording” or analysis fails, `timestamps` is empty and “No captured actions” is shown.

**Possible improvements:**

- Auto-trigger analysis when entering recording-complete (optional).
- Better messaging when there are no steps: e.g. “Process recording to extract steps and enable timestamps”.

### Fault 3: Video Event Listener Dependency

**Location:** `components/studio/RecordingPanel.tsx`

**Current:** The effect that syncs `currentSeconds` from `video.currentTime` depends on `[processId]`. If the video element mounts after the effect runs (e.g. conditional render), listeners may never attach.

**Check:** Verify the video is always mounted when `hasVideo` is true and the effect runs. If not, add a ref-based effect that runs when `videoRef.current` becomes non-null.

---

## 2. Audio Transcription

### Current State

- **README:** Claims “OpenAI Whisper for audio transcription for narrated workflows”.
- **Reality:** No Whisper integration or transcription pipeline in the codebase.
- **Existing pieces:**
  - `Transcript` and `TranscriptSegment` in `lib/process-store.ts`
  - `patchProcessTranscript(id, transcript, ownerId)` – writes transcript to process payload
  - Process payload supports a `transcript` field
  - **Not used:** `patchProcessTranscript` is never called from any route or job

### Required Implementation

1. **Extract audio from video**
   - Use FFmpeg or a Node.js wrapper (e.g. `fluent-ffmpeg`) to extract audio from the uploaded WebM.
   - Save as temporary WAV/MP3 for Whisper.

2. **Call Whisper**
   - OpenAI Whisper API: `POST https://api.openai.com/v1/audio/transcriptions`
   - Or use `openai-whisper` if running locally.

3. **Persist transcript**
   - Map Whisper segments to `TranscriptSegment` (`startMs`, `endMs`, `text`).
   - Call `patchProcessTranscript(processId, transcript)` after transcription.

4. **Integration point**
   - After video upload and/or in parallel with Gemini analysis.
   - For example: `triggerProcessAnalysis` → after Gemini, run `runTranscriptionJob` → `patchProcessTranscript`.

5. **Environment**
   - Add `OPENAI_API_KEY` (if using Whisper API).
   - Add optional config (e.g. skip transcription if no audio track).

6. **UI**
   - Ensure any “Transcript” or “Audio” section reads from `payload.transcript`.
   - Add loading/error states for transcription.

### Files to Add/Modify

| File | Change |
|------|--------|
| `lib/transcription.ts` (new) | Extract audio, call Whisper, build `Transcript` |
| `lib/process-analysis.ts` | Call transcription after or in parallel with Gemini |
| `app/api/process/[id]/transcript/route.ts` (optional) | API to trigger or fetch transcript |
| Components that show transcript | Use `payload.transcript` when present |

---

## 3. Recommended Implementation Order

1. **Timestamp fix (Fault 1)** – Small change in `process-presenter.ts` to handle AI steps correctly.
2. **Timestamp UX** – Clear messaging when there are no steps; consider auto-triggering analysis.
3. **Transcription** – New transcription pipeline and integration with process analysis.

---

## 4. Quick Reference: Key Files

| Purpose | File |
|---------|------|
| Build timestamps | `lib/process-presenter.ts` – `buildRecordingTimestamps`, `buildWorkflowSteps` |
| Video + timestamps UI | `components/studio/RecordingPanel.tsx` |
| Process payload & transcript | `lib/process-store.ts` – `patchProcessTranscript` |
| Gemini analysis (steps) | `lib/process-analysis.ts`, `lib/video-understanding.ts` |
| Recording flow | `components/dashboard/Dashboard.tsx`, `app/api/process/complete/route.ts` |

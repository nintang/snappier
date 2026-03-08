# Snappier Architecture Overview

Snappier turns screen recordings into automated workflows. This document describes the full architecture: **record → analyze → generate workflow → execute**.

---

## 1. High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                              FRONTEND (Next.js 15 + React 19)                     │
│  Dashboard  │  Studio (Workflow Editor)  │  Connections  │  Runs  │  Auth (Clerk)  │
└─────────────────────────────────────────────────────────────────────────────────┘
                                         │
                                         ▼
┌─────────────────────────────────────────────────────────────────────────────────┐
│                              API ROUTES (app/api/)                               │
│  process  │  run-workflow  │  chat  │  connections  │  toolkits  │  runs         │
└─────────────────────────────────────────────────────────────────────────────────┘
                                         │
          ┌──────────────────────────────┼──────────────────────────────┐
          ▼                              ▼                              ▼
┌──────────────────┐          ┌──────────────────┐          ┌──────────────────┐
│   lib/ CORE      │          │   EXTERNAL APIs  │          │   STORAGE        │
│ process-store    │          │ Gemini (video)   │          │ R2 / .process-   │
│ workflow-planner │          │ AI Gateway       │          │ store/ (local)   │
│ workflow-executor│          │ (Claude)         │          │ run-store        │
│ video-understand │          │ Composio (tools) │          │ generated-workflow│
│ trace-semantics  │          │ Clerk (auth)     │          │ store            │
└──────────────────┘          └──────────────────┘          └──────────────────┘
```

---

## 2. Directory Structure

| Directory | Purpose |
|-----------|---------|
| **`app/`** | Next.js App Router: pages and API routes |
| **`app/api/`** | REST API for process lifecycle, runs, connections, chat |
| **`components/`** | React UI: Dashboard, Studio, Connect, Runs, UI primitives |
| **`lib/`** | Core logic: stores, AI integration, workflow pipeline |
| **`workflows/`** | Workflow runtime entry points (Vercel-style `"use workflow"`) |
| **`app/.well-known/workflow/v1/`** | Vercel Workflow runtime manifest & step handlers |

---

## 3. Core Data Flow

### Phase 1: Record

1. **Dashboard** (`/start`) uses `MediaRecorder` in the browser.
2. Screen capture is WebM; DOM events (clicks, keydown, navigation) are optional (from extension or future integration).
3. User stops recording; video goes to:
   - **R2**: presigned URL via `POST /api/process/upload-url` → `PUT` to R2.
   - **Inline**: base64 in `POST /api/process`.

### Phase 2: Create Process

```
POST /api/process
├── Creates process in process-store (JSON per owner)
├── Stores video via storage-backend (R2 or .process-store/)
├── Optional trace: SessionTraceV2/V3 (compact DOM events)
└── Redirects to /recording-complete?processId=...
```

Trace can include:

- **deterministicPlan** – structured steps from `lib/deterministic-plan.ts`
- **semanticActions** – higher-level actions from `lib/trace-semantics.ts`

### Phase 3: Analyze (Video Understanding)

```
POST /api/process/[id]/analysis
├── loadProcessResult() → process-store
├── triggerProcessAnalysis() → lib/process-analysis.ts
│   ├── video-understanding.ts → Gemini API (gemini-3-pro-preview)
│   ├── Extracts: title, intent, ui_action, target, timestamps, confidence
│   └── Maps to AiWorkflowStep, patches process payload
└── Persists aiSteps on process
```

### Phase 4: Generate Workflow

```
POST /api/process/[id]/workflow-model
├── Loads process (aiSteps + trace + semanticActions)
├── workflow-planner.ts
│   ├── Uses @ai-sdk/gateway + Claude Haiku
│   ├── tools.ts → Composio toolkit URL matching
│   ├── Output: GeneratedWorkflowModel (nodes, edges, variables)
│   └── Control flow: action, condition, loop_for_each, loop_while, transform
└── generated-workflow-store → .process-store/generated-workflows/{processId}.json
```

### Phase 5: Execute

```
POST /api/run-workflow
├── run-store: create run record
├── Load workflow from generated-workflow-store
├── workflow package: executeGeneratedWorkflowRun
│   └── workflows/execute-generated-workflow.ts
│       └── "use step" → executeGeneratedWorkflowStep
│           └── lib/workflow-executor.ts
│               ├── Uses Composio tools + generateText with tool use
│               └── Updates run status and steps
└── Returns runId for status polling
```

---

## 4. Key Modules

| Module | Responsibility |
|--------|----------------|
| **`process-store.ts`** | Process CRUD, trace compaction (V3), video keys, analysis state. Builds `ProcessPayload` from trace + aiSteps. |
| **`process-types.ts`** | Types: `TraceEvent`, `SessionTraceV2`, `SemanticAction`, `AiWorkflowStep`, `ProcessPayload`. |
| **`trace-semantics.ts`** | Turns raw DOM events into semantic actions (clicks, navigation, form input, etc.). |
| **`deterministic-plan.ts`** | Groups inputs and clicks into structured steps with selectors and values. |
| **`video-understanding.ts`** | Gemini multimodal video API, step extraction with progress. |
| **`process-analysis.ts`** | Orchestrates Gemini analysis, patches process with `aiSteps`. |
| **`workflow-planner.ts`** | Intent summarization, Composio tool matching, structured output (Zod). Produces `GeneratedWorkflowModel`. |
| **`workflow-executor.ts`** | Executes workflow steps using Composio tools + `generateText`. |
| **`workflow-model.ts`** | Types: `GeneratedWorkflowNode`, `GeneratedWorkflowEdge`, `GeneratedWorkflowVariable`, validation. |
| **`composio.ts`** | Composio client, OAuth, `getToolsForUser`, tool router session. |
| **`tools.ts`** | Composio toolkit catalog, URL pattern → tool matching. |
| **`storage-backend.ts`** | R2 (S3-compatible) or local `.process-store/` for process JSON and videos. |
| **`run-store.ts`** | Run records, step status, logs. Can seed demo runs in dev. |
| **`generated-workflow-store.ts`** | Persists generated workflows by process ID. |
| **`process-presenter.ts`** | Builds `WorkflowStep[]` and timestamps for UI from trace/aiSteps. |

---

## 5. Data Stores

| Data | Storage | Path / Key |
|------|---------|------------|
| **Process payloads** | storage-backend | `processes/{owner}/{id}.json` |
| **Videos** | storage-backend | `videos/{owner}/{id}.webm` (or mp4/ogv) |
| **Runs** | storage-backend | `runs/{runId}.json` |
| **Generated workflows** | Local FS | `.process-store/generated-workflows/{processId}.json` |

**storage-backend**

- **Production**: Cloudflare R2 (S3-compatible API)
- **Dev**: Local `.process-store/` unless `USE_R2=1`
- Base dir: `lib/process-store-dir.ts` (env `PROCESS_STORE_DIR` or default)

---

## 6. API Surface

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/process` | GET | List processes for user |
| `/api/process` | POST | Create process (trace, activities, optional inline video) |
| `/api/process/upload-url` | POST | Presigned R2 upload URL |
| `/api/process/complete` | POST | Mark process complete (post-upload) |
| `/api/process/[id]` | GET | Fetch process by ID |
| `/api/process/[id]/analysis` | POST | Trigger Gemini video analysis |
| `/api/process/[id]/workflow-model` | GET/POST | Get or generate workflow model |
| `/api/process/[id]/video` | GET | Stream video from R2/local |
| `/api/process/[id]/detected-tools` | GET | Detected Composio tools for process |
| `/api/run-workflow` | POST | Execute generated workflow |
| `/api/runs` | GET | List runs |
| `/api/runs/[id]` | GET | Fetch run status and steps |
| `/api/chat` | POST | Chat API (AI Gateway) |
| `/api/connections/*` | * | Composio OAuth (initiate, callback, disconnect, status, all) |
| `/api/toolkits` | GET | Composio toolkit catalog |

---

## 7. Pages & Routing

| Route | Purpose |
|-------|---------|
| `/` | Redirects to `/start` |
| `/start` | Main dashboard (record, recent processes) |
| `/studio/[id]` | Workflow studio editor for process `id` |
| `/recording-complete` | Post-recording (trigger analysis, go to studio) |
| `/process-completed` | Post-processing completion |
| `/connections` | Connected SaaS apps (Composio OAuth) |
| `/connect/[id]` | OAuth connect flow for app `id` |
| `/runs` | Run history (public for demo) |
| `/sign-in`, `/sign-up` | Clerk auth |
| `/video-understanding-demo` | Standalone Gemini video demo |

---

## 8. External Integrations

| Service | Role |
|---------|------|
| **Clerk** | Auth. `auth()` in API routes; `clerkMiddleware` in `middleware.ts`. Public routes: sign-in, sign-up, runs, connections callback. |
| **Gemini** (`@google/genai`) | Video understanding, step extraction from recordings. |
| **AI Gateway** (`@ai-sdk/gateway`) | Claude Haiku for workflow planner and executor. |
| **Composio** | OAuth, 100+ tool integrations, tool catalog, tool execution. |
| **Cloudflare R2** | Video and process storage (S3-compatible). |

---

## 9. Workflow Runtime

- Uses **Vercel Workflow** (`workflow` package): `"use workflow"` / `"use step"` in `workflows/execute-generated-workflow.ts`
- `.well-known/workflow/v1/` exposes flow/step handlers and manifest
- Middleware excludes `.well-known/workflow` from Clerk protection

---

## 10. Trace & Step Pipeline (Signal Processing)

```
Raw DOM Events (clicks, keydown, navigation)
    │
    ▼ trace-semantics.ts
Semantic Actions (grouped, deduped, labeled)
    │
    ▼ deterministic-plan.ts
Deterministic Plan (steps with selectors, values)
    │
    ▼ video-understanding.ts (Gemini)
AI Workflow Steps (intent, confidence, timestamps)
    │
    ▼ process-presenter.ts
WorkflowStep[] for UI
    │
    ▼ workflow-planner.ts
GeneratedWorkflowModel (nodes, edges, Composio tools)
```

---

## 11. Chrome Extension

- README mentions a Manifest V3 extension for recording and DOM events.
- `chrome-extension/` is **not** in the repo; the Dashboard uses browser `MediaRecorder` directly, so recording works without it.

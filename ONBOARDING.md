# Snappier — Teammate Onboarding Guide

> "Record your browser workflow once. Snappier uses AI to understand it, plan it, and execute it across 100+ SaaS tools automatically."

This document gives you everything you need to understand what Snappier is, how the codebase is structured, and how to run it locally.

---

## Table of Contents

1. [Product Context](#1-product-context)
2. [How It Works — End-to-End](#2-how-it-works--end-to-end)
3. [Tech Stack](#3-tech-stack)
4. [System Architecture](#4-system-architecture)
5. [Directory Tree & Codebase Walkthrough](#5-directory-tree--codebase-walkthrough)
6. [Key API Routes](#6-key-api-routes)
7. [Local Setup](#7-local-setup)
8. [Running Tests](#8-running-tests)

---

## 1. Product Context

### The Problem

Setting up workflow automation (Zapier, Make, n8n) is painful. You have to:
- Manually configure every trigger, action, and field mapping
- Understand tool-specific API schemas
- Translate what you do in your head into the builder's block-based language

Non-technical users are locked out entirely. Even developers waste hours configuring automations for tasks they already know how to do manually.

### Our Solution: Show, Don't Tell

Tools like Zapier have tried to close this gap — they even added AI features. But their AI still requires you to describe what you want: you're writing prompts, selecting triggers, and mapping fields. You're still the one who has to translate the task into the tool's language.

Snappier takes a different approach entirely. **You don't prompt anything.** You just open the app, hit Record, and do the task once like you normally would. Snappier watches what you did — the AI figures out the intent, maps it to the right tools, and builds the automation for you. The only human interaction required is pressing Record.

### The 5-Step Loop

```
1. RECORD   →  In-app recording captures your screen (video + DOM events) as you work
2. UNDERSTAND → Google Gemini watches the video and extracts structured steps & intent
3. PLAN     →  Claude generates an executable workflow (nodes, edges, tool mappings)
4. EXECUTE  →  Composio runs the workflow across your connected SaaS tools
5. REPLAY   →  Run the same workflow again with one click, or schedule it
```

---

## 2. How It Works — End-to-End

### Data Flow

```
In-app Screen Recorder
  (captures WebM video + DOM click/keyboard/navigation events)
         │
         ▼
POST /api/process/complete
  (stores video in Cloudflare R2, creates a ProcessRecord with processId)
         │
         ▼
POST /api/process/[id]/analysis
  (uploads video to Gemini Files API → polls until ACTIVE →
   Gemini extracts structured AiWorkflowStep[] with title, intent,
   ui_action, target, confidence, timestamps → saved to ProcessRecord)
         │
         ▼
GET /api/process/[id]/detected-tools
  (matches URLs visited during recording against Composio toolkit registry →
   returns list of detected SaaS tools, e.g. "gmail", "googlesheets")
         │
         ▼
POST /api/process/[id]/workflow-model
  (Claude Haiku filters noise + summarizes intent →
   Claude plans GeneratedWorkflowModel: nodes, edges, variables, output bindings →
   saved to generated-workflow-store)
         │
         ▼
User edits workflow in Studio  →  PATCH /api/process/[id]/workflow-model
         │
         ▼
POST /api/run-workflow
  (creates RunRecord → for each action node: Claude Sonnet selects
   and calls the right Composio tool with inferred parameters →
   outputs from each step passed as context to the next →
   full audit log written per step)
         │
         ▼
GET /api/runs/[runId]
  (user views execution history: per-step status, logs, errors)
```

### Multi-Modal Input Fusion

The system triangulates intent from **three sources** for high accuracy:
- **Video frames** (Gemini): What the user was visually doing on screen
- **DOM events** (in-app recorder): Exact clicks, keystrokes, and navigation events
- **Audio narration** (Whisper): What the user said while recording

These are cross-referenced to filter noise and increase confidence in each extracted step.

---

## 3. Tech Stack

| Layer | Technology | Notes |
|-------|-----------|-------|
| **Web Framework** | Next.js 15 (App Router) + React 19 | Full-stack in one repo |
| **Language** | TypeScript 5.7 (strict mode) | Zod for runtime validation |
| **Styling** | Tailwind CSS + Framer Motion | |
| **Auth** | Clerk (`@clerk/nextjs`) | Google OAuth + email; middleware-enforced |
| **Video Understanding** | Google Gemini (`@google/genai`) | Model: `gemini-3-pro-preview` |
| **Workflow Planning** | Anthropic Claude via Vercel AI SDK | Haiku for intent summarization, Sonnet for execution |
| **Model Routing** | Vercel AI Gateway (`@ai-sdk/gateway`) | Unified multi-provider LLM interface |
| **SaaS Integrations** | Composio (`@composio/core`, `@composio/vercel`) | 100+ pre-built tool integrations + OAuth |
| **Audio Transcription** | OpenAI Whisper (`openai`) | Used during recording analysis |
| **Storage (production)** | Cloudflare R2 (`@aws-sdk/client-s3`) | S3-compatible; stores videos + JSON records |
| **Storage (development)** | Local filesystem | Auto-selected when R2 env vars absent |
| **Workflow Graph UI** | React Flow (`@xyflow/react`) | Interactive node editor in Studio |
| **Background Jobs** | Vercel Workflow SDK (`workflow` v4.1.0-beta.57) | Orchestrates long-running analysis tasks |
| **Schema Validation** | Zod v4 | Used for workflow model, API bodies, LLM output parsing |
| **Testing** | Vitest | 22+ test files in `lib/__tests__/` |

---

## 4. System Architecture

### Layers

```
┌─────────────────────────────────────────────────────────────┐
│  BROWSER (Next.js frontend)                                 │
│  /start → /studio/[id] → /connections → /runs               │
└─────────────────────┬───────────────────────────────────────┘
                      │  HTTP (same-origin)
┌─────────────────────▼───────────────────────────────────────┐
│  NEXT.JS API ROUTES  (/app/api/**)                          │
│  Thin controllers — auth check, parse body, call lib/       │
└──────┬──────────────┬────────────────┬──────────────────────┘
       │              │                │
┌──────▼──────┐ ┌─────▼──────┐ ┌──────▼──────────────────────┐
│  lib/        │ │  External  │ │  Storage Backend             │
│  Core Logic  │ │  AI APIs   │ │  (R2 or local filesystem)    │
│              │ │            │ │                              │
│ process-store│ │ Gemini     │ │  /processes/{userId}/{id}    │
│ workflow-    │ │ Claude     │ │  /videos/{userId}/{id}       │
│  planner     │ │ Composio   │ │  /runs/{runId}               │
│ workflow-    │ │ Whisper    │ │  /workflows/{userId}/{id}    │
│  executor    │ │ Clerk      │ └──────────────────────────────┘
│ trace-       │ └────────────┘
│  semantics   │
└──────────────┘
```

### Authentication Model

Clerk handles user auth. The middleware in [middleware.ts](middleware.ts) enforces auth on all routes except:
- `/sign-in`, `/sign-up` — auth pages
- `/runs/*`, `/api/runs/*` — publicly viewable (demo-friendly)
- `/api/connections/callback` — OAuth redirect target (must be public)

### Storage Model

There is **no SQL or NoSQL database**. All data is stored as JSON files, namespaced by user:

| Data | Storage Key |
|------|------------|
| Recording metadata | `processes/{userId}/{processId}.json` |
| Video files | `videos/{userId}/{processId}.webm` |
| Generated workflows | `workflows/{userId}/{processId}.json` |
| Run history | `runs/{runId}.json` |

`lib/storage-backend.ts` provides a `StorageBackend` interface with two implementations — `R2StorageBackend` (production) and `FilesystemStorageBackend` (development). The correct one is auto-selected based on whether R2 environment variables are present.

### Composio Integration

Composio acts as the execution layer. It provides:
- Pre-built OAuth flows for 100+ SaaS tools (Gmail, Slack, Google Sheets, etc.)
- Standardized action schemas that Claude can call via tool use
- `createToolRouterSession()` that gives Claude a unified tool-use surface

When a user connects a tool (e.g., Gmail), the OAuth token lives in Composio — Snappier never sees it directly.

---

## 5. Directory Tree & Codebase Walkthrough

```
TreeHacks/
│
├── app/                              # Next.js App Router — pages and API routes
│   ├── api/
│   │   ├── process/
│   │   │   ├── route.ts              # GET (list recordings) + POST (list existing)
│   │   │   ├── complete/route.ts     # In-app recorder submits video + trace here
│   │   │   ├── upload-url/route.ts   # Generates presigned R2 upload URLs
│   │   │   └── [id]/
│   │   │       ├── route.ts          # GET single process details
│   │   │       ├── analysis/route.ts # POST → triggers Gemini video analysis
│   │   │       ├── detected-tools/route.ts  # GET → SaaS tool detection from URLs
│   │   │       ├── workflow-model/route.ts  # GET/POST/PATCH workflow generation & editing
│   │   │       └── video/route.ts    # GET → streams the video file
│   │   ├── run-workflow/route.ts     # POST → executes a workflow via Composio
│   │   ├── runs/
│   │   │   ├── route.ts             # GET → list all runs
│   │   │   └── [id]/route.ts        # GET → single run details + step logs
│   │   ├── connections/
│   │   │   ├── initiate/route.ts    # POST → start Composio OAuth flow
│   │   │   ├── callback/route.ts    # GET → OAuth redirect handler (public route)
│   │   │   ├── all/route.ts         # GET → list connected accounts
│   │   │   ├── status/route.ts      # GET → check if toolkit is connected
│   │   │   └── disconnect/route.ts  # POST → revoke a connection
│   │   ├── toolkits/route.ts        # GET → list available Composio toolkits
│   │   ├── chat/route.ts            # POST → streaming chat with workflow assistant
│   │   └── video-understanding/route.ts  # POST → direct Gemini analysis endpoint
│   │
│   ├── start/page.tsx               # Dashboard — lists all recordings
│   ├── studio/[id]/page.tsx         # Workflow editor — React Flow graph + step panel
│   ├── connections/page.tsx         # OAuth connection management UI
│   ├── runs/page.tsx                # Execution history viewer
│   ├── recording-complete/page.tsx  # Post-recording confirmation
│   ├── sign-in/page.tsx             # Clerk sign-in
│   ├── sign-up/page.tsx             # Clerk sign-up
│   ├── layout.tsx                   # Root layout — wraps app with ClerkProvider
│   └── page.tsx                     # Root → redirects to /start
│
├── components/
│   ├── studio/
│   │   ├── WorkflowStudio.tsx       # Main editor shell (state, toolbar, layout)
│   │   ├── WorkflowGraph.tsx        # React Flow canvas with custom node types
│   │   ├── StepsPanel.tsx           # Left sidebar — list of workflow steps
│   │   └── (other editor sub-components)
│   ├── dashboard/                   # Recording cards, workflow status summaries
│   ├── connect/                     # OAuth connection flow UI components
│   ├── runs/                        # Run history display, step log viewer
│   └── ui/                          # Shared primitives (buttons, cards, etc.)
│
├── lib/                             # Core business logic — this is where the real work happens
│   │
│   ├── process-types.ts             # ★ All core TypeScript types
│   │                                #   TraceEvent, SemanticAction, AiWorkflowStep,
│   │                                #   ProcessPayload, SessionTraceV3
│   │
│   ├── process-store.ts             # ★ Process record CRUD + storage orchestration
│   │                                #   Read/write all process metadata
│   │                                #   In-memory locking
│   │
│   ├── storage-backend.ts           # R2StorageBackend + FilesystemStorageBackend
│   │                                #   Interface: putText, getText, putBinary, etc.
│   │
│   ├── process-store-dir.ts         # Resolves local storage path
│   │                                #   Returns /tmp/.process-store on serverless
│   │
│   ├── video-understanding.ts       # ★ Gemini integration
│   │                                #   analyzeVideo() → VideoUnderstandingStep[]
│   │                                #   Polls Gemini Files API until video is ACTIVE
│   │                                #   Low temperature (0.2) for consistency
│   │
│   ├── process-analysis.ts          # Orchestrates the full analysis pipeline
│   │                                #   Calls Gemini → maps steps → stores result
│   │                                #   In-memory job queue
│   │
│   ├── trace-semantics.ts           # Raw DOM events → SemanticAction[]
│   │                                #   Groups micro-actions into meaningful steps
│   │                                #   Deduplicates clicks within 250ms window
│   │
│   ├── workflow-planner.ts          # ★ Claude-powered workflow generation
│   │                                #   planGeneratedWorkflow() — main entry point
│   │                                #   Noise filtering, intent summarization (Haiku)
│   │                                #   Tool mapping, output bindings (Sonnet)
│   │                                #   Returns GeneratedWorkflowModel
│   │
│   ├── workflow-model.ts            # Zod schema for GeneratedWorkflowModel
│   │                                #   Nodes: action, condition, loop, transform, trigger
│   │                                #   Edges: sequence, true/false, loop_body/done
│   │                                #   Variables: workflow/node/loop scoped
│   │
│   ├── generated-workflow-store.ts  # Workflow persistence (R2 or filesystem)
│   │                                #   Key: workflows/{userId}/{processId}.json
│   │
│   ├── workflow-executor.ts         # ★ Composio execution engine
│   │                                #   executeWorkflow() loops over action nodes
│   │                                #   Claude Sonnet selects + calls Composio tools
│   │                                #   Control flow nodes are currently SKIPPED
│   │
│   ├── composio.ts                  # Composio client singleton
│   │                                #   getToolsForUser, isToolConnected,
│   │                                #   initiateConnection, createToolRouterSession
│   │
│   ├── tools.ts                     # SaaS tool detection + toolkit catalog cache
│   │                                #   detectToolsForProcess() matches URLs → slugs
│   │                                #   5-minute cache for toolkit list
│   │
│   ├── deterministic-plan.ts        # Step repeatability/determinism analysis
│   │                                #   Detects loops, conditionals, data transforms
│   │
│   ├── run-store.ts                 # RunRecord CRUD (execution history)
│   │                                #   Per-step status, logs (capped at 500 lines)
│   │
│   ├── process-presenter.ts         # Shapes raw data for UI consumption
│   │
│   ├── trace-quality.ts             # Quality scoring for extracted steps
│   │
│   ├── use-workflow-draft.ts        # React hook for local workflow editing state
│   │
│   └── __tests__/                   # Vitest test suite
│       └── (22+ test files)
│
├── middleware.ts                    # Clerk auth middleware (route protection rules)
├── next.config.ts                   # Next.js config (withWorkflow wrapper, 128MB body)
├── tsconfig.json                    # TypeScript config (strict, path alias @/*)
├── vitest.config.ts                 # Vitest test runner config
├── package.json                     # Dependencies and npm scripts
├── .env                             # ⚠️ Local secrets — DO NOT COMMIT
├── README.md                        # Public-facing project description (DevPost)
└── HANDOFF.md                       # Original hackathon handoff document
```

---

## 6. Key API Routes

### Process / Recording

| Method | Route | What it does |
|--------|-------|-------------|
| `POST` | `/api/process/complete` | In-app recorder submits video + DOM trace here |
| `GET` | `/api/process` | List all recordings for the authenticated user |
| `GET` | `/api/process/[id]` | Fetch a single recording's full metadata |
| `GET` | `/api/process/[id]/video` | Stream the video file |
| `POST` | `/api/process/[id]/analysis` | Trigger Gemini video analysis |
| `GET` | `/api/process/[id]/detected-tools` | Auto-detect SaaS tools from visited URLs |
| `GET/POST/PATCH` | `/api/process/[id]/workflow-model` | Fetch, generate, or edit the workflow |

### Execution

| Method | Route | What it does |
|--------|-------|-------------|
| `POST` | `/api/run-workflow` | Execute a workflow via Composio |
| `GET` | `/api/runs` | List execution history |
| `GET` | `/api/runs/[id]` | Get run details + per-step logs |

### OAuth / Connections

| Method | Route | What it does |
|--------|-------|-------------|
| `POST` | `/api/connections/initiate` | Start Composio OAuth flow for a toolkit |
| `GET` | `/api/connections/callback` | OAuth redirect handler (public) |
| `GET` | `/api/connections/all` | List user's connected SaaS accounts |
| `GET` | `/api/connections/status` | Check if a specific toolkit is connected |
| `POST` | `/api/connections/disconnect` | Revoke a connection |
| `GET` | `/api/toolkits` | List all available Composio integrations |

---

## 7. Local Setup

### Prerequisites

- Node.js 20+
- npm
- A Cloudflare R2 bucket (optional for local dev — local filesystem is used as fallback)
- API keys for: Anthropic, Google Gemini, Composio, OpenAI, Vercel AI Gateway, Clerk

### Installation

```bash
git clone <repo-url>
cd TreeHacks
npm install
```

### Environment Variables

Create a `.env` file in the project root (there is no `.env.example` yet). Copy the table below and fill in your keys:

```bash
# ─── Required ────────────────────────────────────────────────────────────────

# Anthropic API key (for Claude — workflow planning + execution)
ANTHROPIC_API_KEY=sk-ant-...

# Vercel AI Gateway key (routes LLM calls through the gateway)
AI_GATEWAY_API_KEY=vck_...

# Composio API key (SaaS integrations + OAuth management)
COMPOSIO_API_KEY=ak_...

# OpenAI API key (Whisper audio transcription)
OPENAI_API_KEY=sk-proj-...

# Google Gemini API key (video understanding — required, throws on missing)
GEMINI_API_KEY=...

# Clerk authentication keys (get from clerk.com dashboard)
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_...
CLERK_SECRET_KEY=sk_...

# ─── Required for Production (optional in local dev) ─────────────────────────

# Cloudflare R2 storage (if absent, local filesystem is used instead)
R2_ACCOUNT_ID=...
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
R2_BUCKET_NAME=...

# ─── Optional Overrides ───────────────────────────────────────────────────────

# Override the Gemini model (default: gemini-3-pro-preview)
# GEMINI_VIDEO_MODEL=gemini-3-pro-preview

# Override the Claude model for workflow planning (default: anthropic/claude-3-5-haiku-latest)
# WORKFLOW_PLANNER_MODEL=anthropic/claude-3-5-haiku-latest

# Override local storage directory (default: ./.process-store or /tmp/.process-store)
# PROCESS_STORE_DIR=/path/to/storage

# Force R2 usage even in development
# USE_R2=true

# Seed demo runs on startup (default: "1" = enabled; set to "0" to disable)
# SEED_DEMO_RUNS=0
```

### Running Locally

```bash
npm run dev           # Start Next.js dev server at http://localhost:3000
npm run dev:turbo     # Same, but with Turbopack (experimental, faster HMR)
```

Navigate to `http://localhost:3000`. You will be redirected to `/start` (the dashboard).

### Local Storage

In local development (no R2 vars set), recording data is stored in `.process-store/` at the repo root. This directory is auto-created and is gitignored. You can inspect it directly to understand the JSON data structures.

---

## 8. Running Tests

```bash
npm run test          # Run full Vitest suite once
npm run test:watch    # Watch mode — re-runs on file changes
npm run lint          # ESLint check
```

Tests live in [lib/__tests__/](lib/__tests__/) and cover the core library modules (workflow planner, process store, video understanding, etc.).

---

*Last updated: February 2026. For questions, ask in teams*

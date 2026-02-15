# Code-Derived Output Schema (No Real Recording Samples)

This document summarizes recording output structures from source code.

Reference fixture:
- `lib/__tests__/fixtures/recorded-screen-output.fixture.ts`
- `lib/example-recording.ts` (simulated end-to-end scenario fixture used by `/api/process/example`)

## 1. Process Payload

Defined in `lib/process-store.ts`:

- `ProcessPayload`
  - `sourceTabId: number | null`
  - `startedAt: string`
  - `completedAt: string`
  - `note: string`
  - `video: ProcessVideo | null`
  - `activities: ProcessActivity[]`
  - `trace: SessionTraceV2 | null`
  - `aiSteps: AiWorkflowStep[] | null`

## 2. Trace Event Model

Primary event union: `TraceEvent`.

Common fields:
- `eventId`, `sessionId`, `type`, `timestamp`, `elapsedMs`, `tabId`
- `url`, `pageTitle`, `area`, `target`, `selector`, `label`, `details`

Event types:
- `ui.click`
- `ui.keydown`
- `ui.input`
- `ui.change`
- `ui.submit`
- `page.navigation`
- `page.visibility`
- `page.dom_summary`
- `tab.activated`
- `tab.updated`
- `ui.unknown`

## 3. Trace Containers

### SessionTraceV2 (runtime/in-memory API shape)
- `version: "2.0"`
- `sessionId`, `startedAt`, `completedAt`
- `rawEvents: TraceEvent[]`
- `semanticActions: SemanticAction[]`
- `deterministicPlan?: DeterministicPlan | null`
- `stats`
- `videoOffsetMs?: number`

### SessionTraceV3 (storage-compact shape)
- `version: "3.0"`
- `urlTable: Record<string, string>`
- `actions: CompactTraceAction[]`
- optional `deterministicPlan`
- optional compact stats
- optional `videoOffsetMs`

Notes:
- On save, V2 is compacted to V3 for persistence.
- On load, V3 is hydrated back into V2-style structures.

## 4. Summary + Derived Layers

### AI Summary Steps (`AiWorkflowStep`)
- `kind: string`
- `title: string`
- `description: string`

### Semantic Actions (`SemanticAction`)
- `actionId`, `startMs`, `endMs`, `tabId`
- `kind` (navigate/click/form/search/etc.)
- `description`, `confidence`, `url`, `area`, `evidenceEventIds`
- optional confidence/context metadata

### Deterministic Plan (`DeterministicPlan`)
- `version`, `generatedAt`, `tabIds`, `steps`, optional `unavailableReason`
- step types:
  - `tab.ensure`
  - `tab.activate`
  - `goto`
  - `click`
  - `fill`
  - `press`
  - `submit`

## 5. Current UI Mapping

From `lib/process-presenter.ts`:
- `buildWorkflowSteps(payload)` currently maps in priority:
  1. `aiSteps`
  2. `trace.semanticActions`
  3. `activities`

New in Phase 1:
- `buildGeneratedWorkflowSteps(payload)` maps deterministic plan steps for the Generated Workflow view.

## 6. Workflow Model API (Phase 2 + 3)

Endpoint: `GET /api/process/[id]/workflow-model`

Returns:
- `processId`
- `workflowName`
- `startedAt`, `completedAt`
- `actionSummary`
  - `source`: `ai_steps | semantic_actions | activities`
  - `steps`
  - `timestamps`
- `generatedWorkflow`
  - `version`, `engine`, `status`, `generatedAt`
  - `nodes`, `edges`, `variables`, `unresolvedVariables`
  - `metadata` (reason + counts + tool candidates)

Generation endpoint: `POST /api/process/[id]/workflow-model`

Behavior:
- Runs planner (`lib/workflow-planner.ts`) using Composio tool search + defaults inference.
- Persists result to `.process-store/generated-workflows/<processId>.json`.
- Returns same split workflow model with updated `generatedWorkflow`.

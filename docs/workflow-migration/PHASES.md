# Workflow Migration Phases

## Phase 1: Clarify Existing UI (Completed)

Goal: Make it explicit that the current output is an action summary, not the final generated workflow.

Implemented:
- Rename panel label to `AI Action Summary`.
- Add mode toggle buttons:
  - `Action Summary`
  - `Generated Workflow`
- Keep existing timeline/graph for summary.
- Show generated-workflow mode from deterministic plan steps when available.

Acceptance criteria:
- User can switch between Action Summary and Generated Workflow from the studio panel header.
- Existing AI summary behavior remains unchanged.

---

## Phase 2: Formal Data Contracts for Generated Workflow (Completed)

Goal: Introduce a first-class generated workflow model in API/domain, separate from summary steps.

Scope:
- Add explicit generated workflow type in domain (`tool calls`, `variables`, `edges`, `metadata`).
- Extend process payload or derived API response to return generated workflow section.
- Keep backward compatibility with existing `aiSteps` and deterministic plan.

Acceptance criteria:
- API response clearly separates:
  - `actionSummary` (AI/timeline)
  - `generatedWorkflow` (tool-flow graph model)

Implemented:
- Added formal workflow view-model contracts in `lib/workflow-model.ts`.
- Added endpoint `GET /api/process/[id]/workflow-model`.
- Response now has explicit `actionSummary` and `generatedWorkflow` sections while preserving existing `/api/process/[id]` behavior.

---

## Phase 3: Composio Tool Search + Variable Defaults (Completed)

Goal: Build generated workflow candidates by mapping semantic actions to Composio tools and default inputs.

Scope:
- Implement server planner service:
  - tool discovery/search from recording context
  - tool selection/ranking
  - variable extraction from action context
  - default value inference from tool input schema
- Persist generated workflow draft per process.

Acceptance criteria:
- For each generated step, we store:
  - chosen tool/action
  - required inputs
  - defaults filled where possible
  - unresolved variables flagged

Implemented:
- Added planner service `lib/workflow-planner.ts`.
- Planner uses Composio tool search with lazy-loading and fallbacks.
- Added default inference from tool schema + recording context.
- Added generated workflow draft persistence in `lib/generated-workflow-store.ts`.
- Added generation endpoint behavior:
  - `POST /api/process/[id]/workflow-model` generates + saves draft
  - `GET /api/process/[id]/workflow-model` returns saved generated workflow when available
- Added tests in `lib/__tests__/workflow-planner.test.ts`.

---

## Phase 4: React Flow Rendering for Generated Workflow (Completed)

Goal: Render actual generated tool workflow graph in studio.

Scope:
- Add dedicated node/edge mapping for generated workflow schema.
- Visual distinction between summary graph and generated workflow graph.
- Include variable/default indicators on nodes.

Acceptance criteria:
- Generated workflow mode renders composio/tool-level graph (not summary actions).

Implemented:
- Studio now loads generated workflow model from `GET /api/process/[id]/workflow-model`.
- Added `Generate Flow` action in generated mode, calling `POST /api/process/[id]/workflow-model`.
- Generated mode graph renders planner `nodes` + `edges` via `WorkflowGraph` edge override support.
- Generated mode still displays an empty graph state before generation.

---

## Phase 4.5: Simulated Recording Harness (Completed)

Goal: Validate planner/generation without relying on real user recordings.

Scope:
- Add a code-contract simulated recording payload that mirrors extension output structure.
- Add an API entry point to seed a process from the simulated payload.
- Allow optional auto-generation of the workflow draft on seed.
- Add a dashboard action to open this example directly in generated workflow mode.

Acceptance criteria:
- Team can click one button and see:
  - Action summary timeline from simulated recording actions.
  - Generated workflow graph from planner output.
- No dependency on a real screen/video recording.

Implemented:
- Added simulated payload builder in `lib/example-recording.ts`.
- Added endpoint `POST /api/process/example`.
- Endpoint supports `generateWorkflow: true` to immediately create generated draft.
- Added dashboard CTA `Try Simulated Example`.
- Added URL mode support in studio (`?mode=generated`) for deep-linking.

---

## Phase 5: Execution Path with Vercel AI SDK / Vercel Workflow (Pending)

Goal: Execute generated workflow reliably with auditable run state.

Preferred path:
- Use **Vercel AI SDK** tool-calling loop (with Composio Vercel provider) for iterative execution.

Optional orchestration path:
- Wrap long-running execution and retries in **Vercel Workflow**.

Scope:
- Build run endpoint for generated workflow execution.
- Emit run logs/status per node.
- Persist run metadata in run store.

Acceptance criteria:
- User can execute generated workflow from studio.
- Run status and step outcomes are visible.

---

## Phase 6: Product Hardening (Pending)

Scope:
- Tests for planner mapping and defaults.
- Empty/error states and fallback UX.
- Validation and safety checks for unresolved variables.
- Documentation updates.

Acceptance criteria:
- Stable behavior across recordings with or without AI summary.
- Clear fallback when workflow generation is partial.

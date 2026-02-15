# Workflow Migration Workspace

This folder tracks the migration from a single "AI Generated Workflow" view to two explicit products:

1. **Action Summary View** (existing AI summary of recorded actions)
2. **Generated Workflow View** (actual executable/tool-oriented workflow generated from the recording)

## Current Status

- Phase 1 is implemented in UI:
  - Renamed current panel to **AI Action Summary**.
  - Added mode buttons: **Action Summary** and **Generated Workflow**.
  - Action Summary is timeline-only.
  - Generated Workflow is graph-only and empty in studio until render integration.
- Phase 2 is implemented:
  - Added formal split data contracts (`actionSummary`, `generatedWorkflow`).
  - Added `GET /api/process/[id]/workflow-model`.
- Phase 3 is implemented:
  - Added Composio-based planner and default variable inference.
  - Added generated workflow draft persistence.
  - Added `POST /api/process/[id]/workflow-model` to generate drafts.
- Phase 4 is implemented:
  - Generated mode now calls workflow-model API and renders generated nodes/edges in React Flow.
  - Generated mode remains empty until user clicks `Generate Flow`.
- Added simulated recording test path:
  - `POST /api/process/example` seeds a code-contract recording payload (Gmail -> Slack -> Notion).
  - `POST /api/process/example` with `{ "generateWorkflow": true }` also runs the workflow planner and saves generated draft.
  - Dashboard button `Try Simulated Example` creates example + opens generated graph view.
- Added test fixture for recorder output contract:
  - `lib/__tests__/fixtures/recorded-screen-output.fixture.ts`
- Remaining phases are planned and pending confirmation.

## Files In This Folder

- `docs/workflow-migration/PHASES.md`: phase-by-phase implementation plan and acceptance criteria.
- `docs/workflow-migration/OUTPUT-SCHEMA.md`: code-defined recording and workflow payload structures.
- `docs/workflow-migration/USE-CASES.md`: 3 concrete recording-to-workflow mappings with default variable rules.
- `docs/workflow-migration/CHANGELOG.md`: incremental log of what changed.

## Resume Instructions (After Chat Reset)

1. Open `docs/workflow-migration/PHASES.md`.
2. Find the next phase marked `Pending`.
3. Open `docs/workflow-migration/CHANGELOG.md` for latest implementation history.
4. Continue with one phase at a time and request confirmation before moving forward.

## Simulated Example Run

UI path:
1. Open `/start`.
2. Click `Try Simulated Example`.
3. Studio opens at `/studio/<processId>?mode=generated`.
4. Toggle to `Action Summary` to inspect timeline steps.

API path:
1. `POST /api/process/example` with `{ "generateWorkflow": true }`.
2. Use returned `processId` and call `GET /api/process/{id}/workflow-model`.

## Collaboration Rule

- We proceed one phase at a time.
- After each phase, we pause for your confirmation before starting the next phase.

## External References

- Vercel Workflows docs: https://vercel.com/docs/workflow
- Workflow SDK guides: https://useworkflow.dev/docs/getting-started/nextjs
- Vercel AI SDK tools + multi-step: https://vercel.com/docs/ai-sdk
- Composio tool discovery/search: https://docs.composio.dev/sdk-reference/python-sdk-reference/tools/get-raw-composio-tools

# Workflow Migration Changelog

## 2026-02-15

### Added
- `docs/workflow-migration/README.md`
- `docs/workflow-migration/PHASES.md`
- `docs/workflow-migration/OUTPUT-SCHEMA.md`
- `docs/workflow-migration/USE-CASES.md`
- `docs/workflow-migration/CHANGELOG.md`

### Changed
- Added generated workflow step builder in `lib/process-presenter.ts`:
  - `buildGeneratedWorkflowSteps(payload, maxSteps)`
- Updated studio to support explicit panel modes in `components/studio/WorkflowStudio.tsx`:
  - `summary` mode (AI action summary)
  - `generated` mode (deterministic plan backed)
- Updated steps panel in `components/studio/StepsPanel.tsx`:
  - label rename to `AI Action Summary`
  - added mode buttons: `Action Summary`, `Generated Workflow`
- Updated styles in `components/studio/StepsPanel.module.css` for mode tab controls.
- Adjusted mode behavior in `components/studio/WorkflowStudio.tsx` and `components/studio/StepsPanel.tsx`:
  - `Action Summary` is now timeline-only.
  - `Generated Workflow` is now graph-only and intentionally empty (`steps=[]`) until generation is implemented.
- Added formal workflow model contracts in `lib/workflow-model.ts`:
  - `actionSummary` section (source/steps/timestamps)
  - `generatedWorkflow` section (nodes/edges/variables/metadata)
- Added API endpoint `app/api/process/[id]/workflow-model/route.ts` returning split model.
- Added tests in `lib/__tests__/workflow-model.test.ts`.
- Added Composio-backed planner in `lib/workflow-planner.ts`:
  - tool search
  - tool ranking by step text
  - schema-based defaults and unresolved input extraction
- Added generated workflow draft store in `lib/generated-workflow-store.ts`.
- Extended `app/api/process/[id]/workflow-model/route.ts`:
  - `POST` now generates and persists workflow drafts
  - `GET` now returns saved generated workflow drafts when present
- Added planner tests in `lib/__tests__/workflow-planner.test.ts`.
- Updated `app/api/process/[id]/route.ts` delete behavior to also remove generated workflow drafts.
- Phase 4 studio integration:
  - `components/studio/WorkflowStudio.tsx` now loads and generates `workflow-model` drafts.
  - `components/studio/StepsPanel.tsx` now has generated mode controls (`Generate Flow`, status, unresolved count).
  - `components/studio/WorkflowGraph.tsx` now supports explicit graph edges (`graphEdges`) for generated workflows.
  - `components/studio/WorkflowStudio.module.css` and `components/studio/StepsPanel.module.css` updated for generated graph states.
- Added code-derived recording fixture for tests:
  - `lib/__tests__/fixtures/recorded-screen-output.fixture.ts`
- Added simulated recording builder:
  - `lib/example-recording.ts`
- Added simulated-process API endpoint:
  - `app/api/process/example/route.ts`
  - Supports optional auto-generation when `generateWorkflow=true`.
- Added dashboard simulation CTA in `components/dashboard/Dashboard.tsx`:
  - `Try Simulated Example` creates simulated recording and opens studio in generated mode.
- Added generated mode deep-link support in `components/studio/WorkflowStudio.tsx` via `?mode=generated`.
- Added tests in `lib/__tests__/example-recording.test.ts`.
- Extension dev-origin resilience:
  - Updated `chrome-extension/manifest.json` localhost matching from fixed port `3000` to `http://localhost/*`.
  - Updated `chrome-extension/background.js` to resolve app origin dynamically (`3000/3001/3002`) before opening `/start`.
  - Updated `chrome-extension/record.js` upload/completion URLs to use dynamically resolved app origin.
- Updated generation trigger UX:
  - `Generate Workflow` action now appears in `Action Summary` view (not Generated view).
  - On successful generation, studio auto-switches to `Generated Workflow` view.

### Validation
- `npm run test -- process-presenter` passed.
- `npm run lint` completed with existing warnings unrelated to this phase.

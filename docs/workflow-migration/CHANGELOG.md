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

### Validation
- `npm run test -- process-presenter` passed.
- `npm run lint` completed with existing warnings unrelated to this phase.

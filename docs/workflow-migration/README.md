# Workflow Migration Workspace

This folder tracks the migration from a single "AI Generated Workflow" view to two explicit products:

1. **Action Summary View** (existing AI summary of recorded actions)
2. **Generated Workflow View** (actual executable/tool-oriented workflow generated from the recording)

## Current Status

- Phase 1 is implemented in UI:
  - Renamed current panel to **AI Action Summary**.
  - Added mode buttons: **Action Summary** and **Generated Workflow**.
  - Added a generated-workflow timeline/graph view backed by deterministic plan steps (code-derived).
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

## Collaboration Rule

- We proceed one phase at a time.
- After each phase, we pause for your confirmation before starting the next phase.

## External References

- Vercel Workflows docs: https://vercel.com/docs/workflow
- Workflow SDK guides: https://useworkflow.dev/docs/getting-started/nextjs
- Vercel AI SDK tools + multi-step: https://vercel.com/docs/ai-sdk
- Composio tool discovery/search: https://docs.composio.dev/sdk-reference/python-sdk-reference/tools/get-raw-composio-tools

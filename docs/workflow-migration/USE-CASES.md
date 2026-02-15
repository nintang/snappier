# Recording-to-Workflow Use Cases (Code-Driven)

These use cases are based on structures produced by code (`TraceEvent`, `SemanticAction`, `AiWorkflowStep`, `DeterministicPlan`) and not on any specific stored recording.

## Use Case 1: Lead Intake -> CRM Update -> Slack Notify

### Recording signal pattern
- `page.navigation` to lead source pages.
- `ui.input` / `ui.change` for lead fields (name, email, company).
- `ui.submit` for form save.
- `tab.activated` + `ui.click` into CRM-like app.

### Generated workflow mapping
1. Parse submitted lead values from semantic/form events.
2. Find CRM tool (Composio toolkit match: `salesforce` or fallback by host/tool search).
3. Execute CRM create/update action.
4. Send Slack confirmation message with created record details.

### Variable defaults
- `source_url`: default from most recent `page.navigation.details.toUrl`.
- `submitted_at`: default from `ui.submit.timestamp`.
- `lead_name`/`lead_email`: default from latest relevant `ui.input` values if present.

---

## Use Case 2: Search Results -> Save to Google Sheets

### Recording signal pattern
- `ui.input` and `ui.keydown` (Enter) on search field.
- `page.navigation` to results pages.
- `ui.click` on target links.
- optional `tab.activated` for review tabs.

### Generated workflow mapping
1. Capture search query and visited result URLs.
2. Find Sheets toolkit (`googlesheets`) via tool search + host detection.
3. Append rows: `query`, `url`, `title`, `captured_at`.

### Variable defaults
- `query`: default from last grouped search `form_edit/search` semantic action.
- `captured_at`: default `new Date().toISOString()` at execution.
- `sheet_name`: default from config (`Leads` or `Results`) if tool schema allows optional tab name.

---

## Use Case 3: Gmail Triage -> Notion Task Creation

### Recording signal pattern
- Navigation/clicks within Gmail-like inbox pages.
- `ui.click` on message rows.
- `ui.input` or `ui.submit` indicating categorization/tagging.
- switching to Notion-like workspace tab.

### Generated workflow mapping
1. Extract triage criteria from semantic actions (labels/keywords/context URL).
2. Find Gmail + Notion tools with Composio search.
3. Fetch matching emails.
4. Create Notion tasks/pages for each matched email.

### Variable defaults
- `time_window`: default `"last_24h"` unless recording indicates another interval.
- `priority`: default `"medium"`.
- `target_database`: default from stored user config; unresolved if required and not inferable.

---

## Defaulting Strategy (Phase 3)

For each selected Composio action:

1. Inspect tool input schema.
2. Fill defaults in this order:
   - inferred from recording (`semanticActions`, event details, URL context)
   - deterministic constants (`timestamp`, source host, run id)
   - safe static defaults for optional params
3. Mark unresolved required fields as `needsUserInput: true`.
4. Persist defaults and unresolved variables on generated workflow node.

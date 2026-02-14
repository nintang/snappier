import type { SemanticAction } from "@/lib/process-store";
import type { StagehandEvent } from "@/lib/types";

/**
 * Maps an array of SemanticActions (from the process store) into
 * StagehandEvents that can be replayed by Browserbase/Stagehand.
 *
 * - kind === "navigate"    → goto event (uses the action's url)
 * - kind === "search"      → goto event (navigates directly to the search URL)
 * - kind === "switch_tab"  → skipped (single-tab Stagehand can't switch tabs)
 * - all other kinds        → act event with a descriptive instruction
 */
export function mapActionsToStagehand(
  semanticActions: SemanticAction[],
): StagehandEvent[] {
  const events: StagehandEvent[] = [];

  for (const action of semanticActions) {
    // Direct navigations and searches — just go to the URL
    if ((action.kind === "navigate" || action.kind === "search") && action.url) {
      events.push({ type: "goto", url: action.url });
      continue;
    }

    // Stagehand operates in a single tab — skip tab switches
    if (action.kind === "switch_tab") {
      continue;
    }

    events.push({
      type: "act",
      instruction: action.description,
    });
  }

  return events;
}

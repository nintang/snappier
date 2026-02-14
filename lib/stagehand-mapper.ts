import type { SemanticAction } from "@/lib/process-store";
import type { StagehandEvent } from "@/lib/types";

/**
 * Maps an array of SemanticActions (from the process store) into
 * StagehandEvents that can be replayed by Browserbase/Stagehand.
 *
 * - kind === "navigate" → goto event (uses the action's url)
 * - all other kinds     → act event (uses "kind: description" as the instruction)
 */
export function mapActionsToStagehand(
  semanticActions: SemanticAction[],
): StagehandEvent[] {
  const events: StagehandEvent[] = [];

  for (const action of semanticActions) {
    if (action.kind === "navigate" && action.url) {
      events.push({ type: "goto", url: action.url });
    } else {
      events.push({
        type: "act",
        instruction: `${action.kind}: ${action.description}`,
      });
    }
  }

  return events;
}

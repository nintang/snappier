import { generateObject } from "ai";
import { createGateway } from "@ai-sdk/gateway";
import { z } from "zod";
import type {
  ProcessPayload,
  ProcessActivity,
  AiWorkflowStep,
} from "@/lib/process-store";

const NOISE_TYPES = new Set([
  "page.dom_summary",
  "page.visibility",
  "ui.unknown",
  "tab.updated",
]);

function filterActivities(activities: ProcessActivity[]): ProcessActivity[] {
  return activities.filter((a) => {
    if (NOISE_TYPES.has(a.type)) return false;
    if (a.details?.changeReason === "heartbeat") return false;
    // Skip initial tab snapshots — pre-existing tabs at recording start
    if (a.type === "page.navigation" && a.details?.trigger === "initial_snapshot") return false;
    return true;
  });
}

function compactActivity(a: ProcessActivity) {
  const entry: Record<string, unknown> = {
    type: a.type,
    action: a.action,
    elapsedMs: a.elapsedMs,
  };
  if (a.label && a.label !== "unknown") entry.label = a.label;
  if (a.pageTitle) entry.pageTitle = a.pageTitle;
  if (a.url) {
    try {
      const u = new URL(a.url);
      entry.url = `${u.hostname}${u.pathname}`;
    } catch {
      entry.url = a.url;
    }
  }
  if (a.target && a.target !== "unknown") entry.target = a.target;
  if (a.type === "ui.keydown" && a.details?.code) {
    entry.key = a.details.code;
  }
  return entry;
}

function buildCompactInput(payload: ProcessPayload): string {
  const filtered = filterActivities(payload.activities);
  const compact = filtered.map(compactActivity);
  return JSON.stringify(compact);
}

const SYSTEM_PROMPT = `You summarize browser recording events into clear, human-readable workflow steps.

Rules:
- Output 3-7 steps that describe what the user actually DID in plain language.
- Use page titles and domains for context, not raw selectors or tab IDs.
- Collapse rapid sequences (e.g. multiple keystrokes) into a single "typed X" step.
- Collapse tab switches that are just navigation into the navigation step.
- Each step must have:
  - kind: MUST be exactly one of: "Navigate", "Click", "Type", "Search", "Submit", "Switch Tab", or "Action"
  - title: short 3-6 word label
  - description: 1 sentence explaining what happened. Wrap specific data values, page names, typed text, button labels, and field names in double quotes so they stand out. Example: Typed "hello world" into the "search" field on "Google"`;

const workflowStepSchema = z.object({
  kind: z.enum([
    "Navigate",
    "Click",
    "Type",
    "Search",
    "Submit",
    "Switch Tab",
    "Action",
  ]),
  title: z.string(),
  description: z.string(),
});

export async function summarizeWorkflow(
  payload: ProcessPayload
): Promise<AiWorkflowStep[]> {
  const apiKey = process.env.AI_GATEWAY_API_KEY;
  if (!apiKey) return [];

  const input = buildCompactInput(payload);
  if (input === "[]") return [];

  const gateway = createGateway({ apiKey });

  const { object: steps } = await generateObject({
    model: gateway("google/gemini-3-flash"),
    schema: workflowStepSchema,
    output: "array",
    system: SYSTEM_PROMPT,
    prompt: `Summarize these browser recording events into workflow steps:\n${input}`,
    temperature: 0,
    maxOutputTokens: 1024,
  });

  return steps.slice(0, 10);
}

import OpenAI from "openai";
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
  - description: 1 sentence explaining what happened. Wrap specific data values, page names, typed text, button labels, and field names in double quotes so they stand out. Example: Typed "hello world" into the "search" field on "Google"
- Respond ONLY with a JSON array. No markdown fences, no explanation.`;

export async function summarizeWorkflow(
  payload: ProcessPayload
): Promise<AiWorkflowStep[]> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return [];

  const input = buildCompactInput(payload);
  if (input === "[]") return [];

  const client = new OpenAI({
    apiKey,
    baseURL: "https://openrouter.ai/api/v1",
  });

  const response = await client.chat.completions.create({
    model: "anthropic/claude-3.5-haiku",
    temperature: 0,
    max_tokens: 1024,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: `Summarize these browser recording events into workflow steps:\n${input}`,
      },
    ],
  });

  const text = response.choices?.[0]?.message?.content?.trim();
  if (!text) return [];

  // Strip markdown fences if the model wraps its output
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");

  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed)) return [];

  return parsed
    .filter(
      (step: unknown): step is AiWorkflowStep =>
        typeof step === "object" &&
        step !== null &&
        typeof (step as AiWorkflowStep).kind === "string" &&
        typeof (step as AiWorkflowStep).title === "string" &&
        typeof (step as AiWorkflowStep).description === "string"
    )
    .slice(0, 10);
}

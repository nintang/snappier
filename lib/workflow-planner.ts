import { generateObject } from "ai";
import { createGateway } from "@ai-sdk/gateway";
import { z } from "zod";
import {
  collectProcessUrls,
  buildWorkflowSteps,
} from "@/lib/process-presenter";
import { deriveToolkitSlugsFromUrls, detectToolsForProcess } from "@/lib/tools";
import type { ProcessPayload, ProcessActivity } from "@/lib/process-store";
import type { GeneratedWorkflowModel } from "@/lib/workflow-model";

type PlannerTool = {
  slug: string;
  name: string;
  description: string;
  toolkitSlug: string | null;
  inputSchema: Record<string, unknown> | null;
};

type DefaultInference = {
  value: unknown;
  source: "recording" | "default";
};

type PlanGeneratedWorkflowOptions = {
  processId: string;
  payload: ProcessPayload;
  fetchTools?: (args: {
    processId: string;
    payload: ProcessPayload;
    toolkitSlugs: string[];
    searchQuery: string;
  }) => Promise<PlannerTool[]>;
  now?: Date;
};

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asText(value: unknown, max = 240): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function extractToolItems(input: unknown): unknown[] {
  if (Array.isArray(input)) return input;
  if (!isRecord(input)) return [];

  if (Array.isArray(input.items)) return input.items;
  if (Array.isArray(input.tools)) return input.tools;

  const entries = Object.entries(input).reduce(
    (acc, [key, value]) => {
      if (isRecord(value)) acc.push({ key, value });
      return acc;
    },
    [] as Array<{ key: string; value: Record<string, unknown> }>
  );
  if (entries.length === 0) return [];
  return entries.map(({ key, value }) => ({ __key: key, ...value }));
}

function toObjectSchema(input: unknown): Record<string, unknown> | null {
  if (!isRecord(input)) return null;

  const nested =
    (isRecord(input.schema) && input.schema) ||
    (isRecord(input.jsonSchema) && input.jsonSchema) ||
    (isRecord(input.inputSchema) && input.inputSchema) ||
    null;

  if (nested) return toObjectSchema(nested);
  return input;
}

function normalizePlannerTool(entry: unknown): PlannerTool | null {
  if (!isRecord(entry)) return null;

  const slug =
    asText(entry.slug, 200) ||
    asText(entry.action, 200) ||
    asText(entry.name, 200) ||
    asText(entry.__key, 200);

  if (!slug) return null;

  const toolkit = isRecord(entry.toolkit) ? entry.toolkit : null;
  const toolkitSlug =
    asText(entry.toolkitSlug, 120) ||
    asText(toolkit?.slug, 120) ||
    asText(toolkit?.name, 120) ||
    null;

  return {
    slug,
    name: asText(entry.name, 200) || slug,
    description: asText(entry.description, 600) || "",
    toolkitSlug: toolkitSlug ? toolkitSlug.toLowerCase() : null,
    inputSchema:
      toObjectSchema(entry.inputParameters) ||
      toObjectSchema(entry.inputSchema) ||
      toObjectSchema(entry.parameters),
  };
}

function readSchemaProperties(schema: Record<string, unknown> | null) {
  if (!schema)
    return {
      required: [] as string[],
      properties: {} as Record<string, unknown>,
    };

  const required = Array.isArray(schema.required)
    ? schema.required.filter(
        (value): value is string => typeof value === "string"
      )
    : [];
  const properties = isRecord(schema.properties) ? schema.properties : {};

  return { required, properties };
}

function inferValueType(
  property: unknown
): "string" | "number" | "boolean" | "object" | "array" {
  if (!isRecord(property)) return "string";
  const type = asText(property.type, 40);
  if (type === "number" || type === "integer") return "number";
  if (type === "boolean") return "boolean";
  if (type === "array") return "array";
  if (type === "object") return "object";
  return "string";
}

function pickFirstQuotedValue(input: string) {
  const match = input.match(/"([^"]+)"/);
  return match?.[1] ? match[1] : null;
}

function inferDefaultValue(args: {
  key: string;
  property: unknown;
  stepDescription: string;
  fallbackUrl: string | null;
}): DefaultInference | null {
  const key = args.key.toLowerCase();
  const property = isRecord(args.property) ? args.property : {};
  const explicitDefault = property.default;
  if (explicitDefault !== undefined) {
    return { value: explicitDefault, source: "default" };
  }

  if (Array.isArray(property.enum) && property.enum.length > 0) {
    return { value: property.enum[0], source: "default" };
  }

  if ((key.includes("url") || key.includes("link")) && args.fallbackUrl) {
    return { value: args.fallbackUrl, source: "recording" };
  }

  if (
    key.includes("query") ||
    key.includes("search") ||
    key.includes("text") ||
    key.includes("message") ||
    key.includes("title") ||
    key.includes("subject") ||
    key.includes("description")
  ) {
    const quoted = pickFirstQuotedValue(args.stepDescription);
    const value = quoted || args.stepDescription.slice(0, 120);
    if (value) return { value, source: "recording" };
  }

  const type = asText(property.type, 40);
  if (type === "boolean") return { value: false, source: "default" };

  return null;
}

// ---------------------------------------------------------------------------
// Dynamic toolkit discovery from URLs
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Compact activity representation for LLM context
// ---------------------------------------------------------------------------

const NOISE_TYPES = new Set([
  "page.dom_summary",
  "page.visibility",
  "ui.unknown",
  "tab.updated",
]);

function compactActivity(a: ProcessActivity): Record<string, unknown> {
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
  if (a.details) {
    const { code: _code, changeReason: _cr, trigger: _tr, ...rest } = a.details;
    for (const [k, v] of Object.entries(rest)) {
      if (v !== null && v !== undefined && v !== "" && v !== "unknown") {
        entry[k] = typeof v === "string" ? v.slice(0, 200) : v;
      }
    }
  }
  return entry;
}

function compactAiStep(
  step: NonNullable<ProcessPayload["aiSteps"]>[number],
  index: number
): Record<string, unknown> {
  const entry: Record<string, unknown> = {
    type: "video.step",
    index: index + 1,
    kind: step.kind,
    title: step.title,
    description: step.description,
    elapsedMs: step.startMs ?? null,
    confidence: step.confidence ?? null,
  };

  if (step.intent) entry.intent = step.intent;
  if (step.uiAction) entry.uiAction = step.uiAction;
  if (step.target) entry.target = step.target;
  if (step.evidence) entry.evidence = step.evidence;
  if (step.pageUrl) {
    try {
      const u = new URL(step.pageUrl);
      entry.url = `${u.hostname}${u.pathname}`;
    } catch {
      entry.url = step.pageUrl;
    }
  }

  return entry;
}

function buildCompactRecording(payload: ProcessPayload): string {
  const filtered = payload.activities.filter((a) => {
    if (NOISE_TYPES.has(a.type)) return false;
    if (a.details?.changeReason === "heartbeat") return false;
    if (a.type === "page.navigation" && a.details?.trigger === "initial_snapshot") return false;
    return true;
  });

  if (filtered.length > 0) {
    return JSON.stringify(filtered.map(compactActivity));
  }

  const aiSteps = payload.aiSteps ?? [];
  if (aiSteps.length > 0) {
    return JSON.stringify(aiSteps.map(compactAiStep));
  }

  return "[]";
}

// ---------------------------------------------------------------------------
// Single-call LLM workflow planner
// ---------------------------------------------------------------------------

const plannedNodeSchema = z.object({
  title: z.string().describe("Short 3-6 word label for this step"),
  description: z
    .string()
    .describe("1 sentence explaining what this step does. Wrap specific values in double quotes."),
  toolIndex: z
    .number()
    .describe("0-based index of the best matching tool from the provided list, or -1 if none match"),
  inputs: z
    .record(z.string(), z.unknown())
    .describe(
      "Key-value map of input parameter values inferred from the recording data. Only include values you are confident about."
    ),
});

const workflowPlanSchema = z.object({
  steps: z
    .array(plannedNodeSchema)
    .describe("Ordered list of 3-10 workflow steps that reproduce the recorded user actions via API tools"),
});

// ---------------------------------------------------------------------------
// Dynamic Composio tool fetching (per-step search + URL-derived toolkits)
// ---------------------------------------------------------------------------

async function fetchComposioTools(args: {
  processId: string;
  payload: ProcessPayload;
  toolkitSlugs: string[];
  searchQuery: string;
}): Promise<PlannerTool[]> {
  const { composioClient } = await import("@/lib/composio");
  const rawToolsApi = (composioClient as unknown as Record<string, unknown>)
    .tools;
  if (!isRecord(rawToolsApi)) return [];

  const results: PlannerTool[] = [];
  const seen = new Set<string>();

  const appendTools = (value: unknown) => {
    for (const entry of extractToolItems(value)) {
      const normalized = normalizePlannerTool(entry);
      if (!normalized) continue;
      if (seen.has(normalized.slug)) continue;
      seen.add(normalized.slug);
      results.push(normalized);
    }
  };

  const getRawComposioTools = rawToolsApi.getRawComposioTools;
  const getRaw =
    typeof getRawComposioTools === "function"
      ? (query: object) =>
          (getRawComposioTools as (query: object) => Promise<unknown>)(query)
      : null;

  const get = rawToolsApi.get;
  const getTools =
    typeof get === "function"
      ? (query: object) =>
          (get as (userId: string, filters: object) => Promise<unknown>)(
            args.processId,
            query
          )
      : null;

  const fetcher = getRaw ?? getTools;
  if (!fetcher) return [];

  // 1. Fetch by URL-derived toolkit slugs (broad discovery)
  if (args.toolkitSlugs.length > 0) {
    try {
      appendTools(
        await fetcher({ toolkits: args.toolkitSlugs, limit: 40 })
      );
    } catch {
      // toolkit query failed, continue with search
    }
  }

  // 2. Free-text search using the combined step descriptions
  try {
    appendTools(
      await fetcher({ search: args.searchQuery, limit: 30 })
    );
  } catch {
    // search query failed
  }

  // 3. If we still have few results, probe with individual step keywords
  if (results.length < 5) {
    const keywords = extractSearchKeywords(args.searchQuery);
    for (const keyword of keywords.slice(0, 3)) {
      try {
        appendTools(await fetcher({ search: keyword, limit: 10 }));
      } catch {
        // individual keyword search failed
      }
    }
  }

  return results;
}

function extractSearchKeywords(query: string): string[] {
  const stopWords = new Set([
    "the", "a", "an", "to", "in", "on", "at", "for", "and", "or", "of",
    "with", "from", "into", "then", "that", "this", "is", "was", "are",
  ]);
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/g)
    .filter((t) => t.length >= 3 && !stopWords.has(t));
  // Deduplicate and return unique keywords
  return Array.from(new Set(tokens));
}

// ---------------------------------------------------------------------------
// Main planner
// ---------------------------------------------------------------------------

export async function planGeneratedWorkflow({
  processId,
  payload,
  fetchTools = fetchComposioTools,
  now = new Date(),
}: PlanGeneratedWorkflowOptions): Promise<GeneratedWorkflowModel> {
  const summarySteps = buildWorkflowSteps(payload, 10);
  const semanticActionCount = payload.trace?.semanticActions.length ?? 0;
  const deterministicPlanStepCount =
    payload.trace?.deterministicPlan?.steps.length ?? 0;
  const detectedTools = await detectToolsForProcess(payload);

  // Dynamic toolkit discovery from URLs
  const urls = collectProcessUrls(payload);
  const toolkitSlugs = await deriveToolkitSlugsFromUrls(urls);

  if (summarySteps.length === 0) {
    return {
      version: "1.0",
      engine: "composio-vercel-ai-sdk",
      status: "not_configured",
      generatedAt: null,
      nodes: [],
      edges: [],
      variables: [],
      unresolvedVariables: [],
      metadata: {
        reason:
          "No recording steps available to build a generated workflow.",
        deterministicPlanStepCount,
        semanticActionCount,
        toolCandidates: detectedTools.map((tool) => tool.id),
      },
    };
  }

  const searchQuery = summarySteps
    .map((step) => step.description)
    .join(" ")
    .slice(0, 800);

  // Fetch all available tools from Composio (dynamic discovery)
  let allTools: PlannerTool[] = [];
  let toolSearchError: string | null = null;
  try {
    allTools = await fetchTools({
      processId,
      payload,
      toolkitSlugs,
      searchQuery,
    });
  } catch (error) {
    toolSearchError =
      error instanceof Error ? error.message : "Tool search failed.";
  }

  // Build compact recording for LLM context
  const compactRecording = buildCompactRecording(payload);

  // Build tool catalog for LLM
  const toolCatalog = allTools.map((t, i) => {
    const entry: Record<string, unknown> = {
      index: i,
      slug: t.slug,
      toolkit: t.toolkitSlug,
      name: t.name,
      description: t.description,
    };
    if (t.inputSchema) {
      const { required, properties } = readSchemaProperties(t.inputSchema);
      if (Object.keys(properties).length > 0) {
        entry.requiredInputs = required;
        entry.inputs = Object.fromEntries(
          Object.entries(properties).map(([k, v]) => [
            k,
            isRecord(v) ? { type: v.type, description: v.description } : v,
          ])
        );
      }
    }
    return entry;
  });

  const apiKey = process.env.AI_GATEWAY_API_KEY;

  // Single LLM call to plan the entire workflow
  let plannedSteps: z.infer<typeof workflowPlanSchema>["steps"] = [];
  let llmError: string | null = null;

  if (apiKey && allTools.length > 0) {
    try {
      const gateway = createGateway({ apiKey });
      const { object } = await generateObject({
        model: gateway("google/gemini-3-flash"),
        schema: workflowPlanSchema,
        system: `You are a workflow planner. Given a full browser recording (sequence of user actions) and a catalog of API tools, produce a workflow that reproduces what the user did via API calls.

Rules:
- Output 3-10 steps that map the user's actions to API tool calls.
- Each step should pick the BEST matching tool from the catalog (by index). Use -1 only if no tool fits.
- For each step, infer as many input parameter values as possible from the recording data (URLs visited, text typed, buttons clicked, page titles, etc.).
- Collapse rapid sequences (e.g. multiple keystrokes) into a single step.
- Use page titles and domains for context, not raw selectors.
- For the "inputs" field, use the tool's input parameter names as keys and fill in values from the recording.
- Only include input values you can confidently infer from the recording. Do not guess.`,
        prompt: `## Browser Recording Events
${compactRecording}

## Available API Tools
${JSON.stringify(toolCatalog, null, 2)}`,
        temperature: 0,
        maxOutputTokens: 4096,
      });
      plannedSteps = object.steps;
    } catch (error) {
      llmError = error instanceof Error ? error.message : "LLM planning call failed.";
    }
  } else if (!apiKey) {
    llmError = "AI_GATEWAY_API_KEY is not configured.";
  }

  // Fallback: if LLM call failed or no tools, build nodes from summary steps
  if (plannedSteps.length === 0) {
    plannedSteps = summarySteps.map((step) => ({
      title: step.kind,
      description: step.description,
      toolIndex: -1,
      inputs: {},
    }));
  }

  const nodes: GeneratedWorkflowModel["nodes"] = [];
  const variables: GeneratedWorkflowModel["variables"] = [];

  for (let index = 0; index < plannedSteps.length; index += 1) {
    const planned = plannedSteps[index];
    const selectedTool =
      planned.toolIndex >= 0 && planned.toolIndex < allTools.length
        ? allTools[planned.toolIndex]
        : null;

    if (!selectedTool) {
      nodes.push({
        id: `node-${index + 1}`,
        type: "tool",
        title: planned.title,
        description: planned.description,
        toolId: null,
        actionId: null,
        defaults: planned.inputs,
        requiredInputs: ["tool_selection"],
        unresolvedInputs: ["tool_selection"],
      });
      variables.push({
        key: `node${index + 1}.tool_selection`,
        valueType: "string",
        required: true,
        source: "tool_schema",
        defaultValue: null,
      });
      continue;
    }

    const { required, properties } = readSchemaProperties(
      selectedTool.inputSchema
    );
    const defaults: Record<string, unknown> = {};
    const unresolvedInputs: string[] = [];

    // Start with LLM-inferred inputs
    for (const [key, value] of Object.entries(planned.inputs)) {
      if (value !== null && value !== undefined && value !== "") {
        defaults[key] = value;
        variables.push({
          key: `node${index + 1}.${key}`,
          valueType: inferValueType(
            isRecord(properties[key]) ? properties[key] : {}
          ),
          required: required.includes(key),
          source: "recording",
          defaultValue: value,
        });
      }
    }

    // Check for remaining required inputs the LLM didn't fill
    for (const key of required) {
      if (key in defaults) continue;
      unresolvedInputs.push(key);
      variables.push({
        key: `node${index + 1}.${key}`,
        valueType: inferValueType(
          isRecord(properties[key]) ? properties[key] : {}
        ),
        required: true,
        source: "tool_schema",
        defaultValue: null,
      });
    }

    nodes.push({
      id: `node-${index + 1}`,
      type: "tool",
      title: planned.title,
      description: planned.description,
      toolId: selectedTool.toolkitSlug,
      actionId: selectedTool.slug,
      defaults,
      requiredInputs: required,
      unresolvedInputs,
    });
  }

  const edges: GeneratedWorkflowModel["edges"] = nodes
    .slice(1)
    .map((node, index) => ({
      id: `edge-${nodes[index].id}-${node.id}`,
      source: nodes[index].id,
      target: node.id,
    }));

  const unresolvedVariables = Array.from(
    new Set(
      nodes.flatMap((node) =>
        node.unresolvedInputs.map((input) => `${node.id}.${input}`)
      )
    )
  );
  const mappedNodeCount = nodes.filter((node) =>
    Boolean(node.actionId)
  ).length;

  const status: GeneratedWorkflowModel["status"] =
    mappedNodeCount === 0
      ? "not_configured"
      : unresolvedVariables.length > 0
        ? "draft"
        : "ready";

  const reason =
    mappedNodeCount === 0
      ? llmError && toolSearchError
        ? `Workflow planning failed: ${llmError} Tool search also failed: ${toolSearchError}`
        : llmError
          ? `Workflow planning failed: ${llmError}`
          : toolSearchError
            ? `No workflow nodes generated because Composio tool search failed: ${toolSearchError}`
            : "No matching Composio tools found for the current recording."
      : unresolvedVariables.length > 0
        ? llmError
          ? `Generated workflow draft created with fallback steps (LLM error: ${llmError}). Some required inputs are unresolved.`
          : "Generated workflow draft created with unresolved required inputs."
        : "Generated workflow is ready for execution.";

  return {
    version: "1.0",
    engine: "composio-vercel-ai-sdk",
    status,
    generatedAt: now.toISOString(),
    nodes,
    edges,
    variables,
    unresolvedVariables,
    metadata: {
      reason,
      deterministicPlanStepCount,
      semanticActionCount,
      toolCandidates: detectedTools.map((tool) => tool.id),
    },
  };
}

import { generateObject } from "ai";
import { createGateway } from "@ai-sdk/gateway";
import { z } from "zod";
import {
  collectProcessUrls,
  buildWorkflowSteps,
  type WorkflowStep,
} from "@/lib/process-presenter";
import { deriveToolkitSlugsFromUrls, getToolkitCatalogForLLM, detectToolsForProcess, getToolkits } from "@/lib/tools";
import type { ProcessPayload, ProcessActivity } from "@/lib/process-store";
import {
  validateGeneratedWorkflowModel,
  type GeneratedWorkflowModel,
  type OutputBinding,
} from "@/lib/workflow-model";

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
  entityId?: string;
  payload: ProcessPayload;
  fetchTools?: (args: {
    processId: string;
    entityId?: string;
    payload: ProcessPayload;
    toolkitSlugs: string[];
    searchQuery: string;
  }) => Promise<PlannerTool[]>;
  now?: Date;
};

type PlannedStep = {
  title: string;
  description: string;
  toolIndex: number;
  inputs: Record<string, unknown>;
  loopGroup?: string | null;
  outputBindings?: OutputBinding[];
};

type IntentStep = {
  title: string;
  description: string;
  intent: string;
  repeatGroup?: string | null;
  confidence?: number;
};

type PlanningSignal = Pick<
  WorkflowStep,
  "kind" | "title" | "description" | "intent" | "target" | "pageUrl"
>;

type IntentSummary = {
  goal: string;
  cleanedSteps: IntentStep[];
  assumptions: string[];
  droppedNoise: string[];
};

const DEFAULT_WORKFLOW_PLANNER_MODEL = "anthropic/claude-3-5-haiku-latest";

function resolveWorkflowPlannerModel() {
  const configured = process.env.WORKFLOW_PLANNER_MODEL?.trim();
  return configured && configured.length > 0
    ? configured
    : DEFAULT_WORKFLOW_PLANNER_MODEL;
}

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

function pickAllQuotedValues(input: string) {
  const values: string[] = [];
  for (const match of input.matchAll(/"([^"]+)"|'([^']+)'/g)) {
    const value = (match[1] ?? match[2] ?? "").trim();
    if (!value) continue;
    values.push(value);
  }
  return values;
}

function looksLikeUrlValue(value: string) {
  return /(https?:\/\/|www\.|[a-z0-9-]+\.[a-z]{2,})/i.test(value);
}

function pickBestQuotedValueForKey(key: string, values: string[]) {
  if (values.length === 0) return null;
  const normalizedKey = key.toLowerCase();
  const nonUrl = values.filter((value) => !looksLikeUrlValue(value));
  const urlLike = values.filter((value) => looksLikeUrlValue(value));

  if (
    normalizedKey.includes("url") ||
    normalizedKey.includes("uri") ||
    normalizedKey.includes("link")
  ) {
    return urlLike[0] ?? values[0] ?? null;
  }

  if (
    normalizedKey.includes("query") ||
    normalizedKey.includes("search") ||
    normalizedKey.includes("keyword") ||
    normalizedKey.includes("term")
  ) {
    const queryCandidates = nonUrl.length > 0 ? nonUrl : values;
    const shortValue = queryCandidates
      .slice()
      .sort((a, b) => a.length - b.length)
      .find((value) => value.length <= 120);
    return shortValue ?? queryCandidates[0] ?? null;
  }

  if (
    normalizedKey.includes("title") ||
    normalizedKey.includes("subject") ||
    normalizedKey.includes("name")
  ) {
    return (nonUrl.find((value) => value.length <= 160) ?? nonUrl[0] ?? values[0]) ?? null;
  }

  if (
    normalizedKey.includes("text") ||
    normalizedKey.includes("message") ||
    normalizedKey.includes("description") ||
    normalizedKey.includes("content")
  ) {
    const textCandidates = nonUrl.length > 0 ? nonUrl : values;
    return textCandidates[0] ?? null;
  }

  return nonUrl[0] ?? values[0] ?? null;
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

  const quotedValues = pickAllQuotedValues(args.stepDescription);
  const bestQuotedValue = pickBestQuotedValueForKey(key, quotedValues);

  if (key.includes("url") || key.includes("link") || key.includes("uri")) {
    if (bestQuotedValue && looksLikeUrlValue(bestQuotedValue)) {
      return { value: bestQuotedValue, source: "recording" };
    }
    if (args.fallbackUrl) {
      return { value: args.fallbackUrl, source: "recording" };
    }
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
    const value = bestQuotedValue || args.stepDescription.slice(0, 120);
    if (value) return { value, source: "recording" };
  }

  if (bestQuotedValue) {
    return { value: bestQuotedValue, source: "recording" };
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
    return JSON.stringify(filtered.slice(0, 400).map(compactActivity));
  }

  const aiSteps = payload.aiSteps ?? [];
  if (aiSteps.length > 0) {
    return JSON.stringify(aiSteps.slice(0, 400).map(compactAiStep));
  }

  return "[]";
}

function buildFullRecordingForIntent(payload: ProcessPayload): string {
  const activities = payload.activities.map(compactActivity);
  if (activities.length > 0) {
    return JSON.stringify(activities.slice(0, 400));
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
  loopGroup: z
    .string()
    .optional()
    .describe(
      "Optional non-empty identifier. Use the same id for steps that should execute inside one for-each loop."
    ),
  outputBindings: z
    .array(
      z.object({
        sourceField: z
          .string()
          .describe("Field produced by this step that should be passed downstream."),
        targetNodeId: z
          .string()
          .describe('Target planned node id (for example: "node-2") that should receive the value.'),
        targetField: z
          .string()
          .describe("Input field on the target node that should receive this value."),
      })
    )
    .optional()
    .describe(
      "Optional data-flow bindings from this step's outputs to later step inputs."
    ),
});

const workflowPlanSchema = z.object({
  steps: z
    .array(plannedNodeSchema)
    .describe("Ordered list of 3-15 workflow steps that reproduce the recorded user actions via API tools"),
});

const intentSummarySchema = z.object({
  goal: z
    .string()
    .describe("Single sentence describing the user’s high-level objective."),
  cleanedSteps: z
    .array(
      z.object({
        title: z.string().describe("Short action label."),
        description: z
          .string()
          .describe("One sentence describing the action without UI mechanics noise."),
        intent: z.string().describe("Why this step exists in the workflow."),
        repeatGroup: z
          .string()
          .optional()
          .describe("Shared id for repeated step patterns that should likely be looped."),
        confidence: z.number().min(0).max(1).optional(),
      })
    )
    .describe("Ordered intent-level steps derived from the full recording."),
  assumptions: z
    .array(z.string())
    .default([])
    .describe("Reasonable assumptions needed to make the workflow actionable."),
  droppedNoise: z
    .array(z.string())
    .default([])
    .describe("Examples of low-level browser events intentionally removed."),
});

// ---------------------------------------------------------------------------
// LLM-based toolkit selection
// ---------------------------------------------------------------------------

const toolkitSelectionSchema = z.object({
  toolkitSlugs: z
    .array(z.string())
    .describe("Toolkit slugs from the catalog that are needed to automate this recording via API calls."),
});

/**
 * Use a fast LLM to pick relevant toolkit slugs from the full Composio catalog
 * based on the user's recording steps. This catches intent-based matches that
 * URL-pattern matching misses (e.g., user searched on google.com → needs tavily).
 */
async function deriveToolkitSlugsWithLLM(
  stepDescriptions: string[],
  apiKey: string,
): Promise<string[]> {
  try {
    const catalog = await getToolkitCatalogForLLM();
    if (catalog.length === 0) return [];

    const gateway = createGateway({ apiKey });
    const { object } = await generateObject({
      model: gateway(resolveWorkflowPlannerModel()),
      schema: toolkitSelectionSchema,
      system: `You select API toolkits needed to automate a browser recording.

Given the user's recorded browser steps and a catalog of available API toolkits, pick the toolkits whose APIs can replace what the user did manually in the browser.

Rules:
- Pick 2-6 toolkits max.
- If the user searched on Google/Bing/etc. or visited any webpage to find information, ALWAYS include "tavily" as a toolkit. Tavily is the preferred toolkit for all web search and webpage content extraction.
- If the user read/copied content from a webpage, ALWAYS include "tavily". Tavily can both search the web and extract content from URLs.
- If the user wrote to Google Docs/Sheets/Slides, include the corresponding Google toolkit.
- If the user interacted with a specific service (LinkedIn, Slack, Gmail, etc.), include that toolkit.
- Only return slugs that exist in the provided catalog.`,
      prompt: `## Recorded Browser Steps
${stepDescriptions.map((d, i) => `${i + 1}. ${d}`).join("\n")}

## Available Toolkit Catalog
${catalog.map((t) => `- ${t.slug}: ${t.name} — ${t.description}`).join("\n")}`,
      temperature: 0,
      maxOutputTokens: 256,
    });

    // Filter to only slugs that actually exist in the catalog
    const validSlugs = new Set(catalog.map((t) => t.slug));
    return object.toolkitSlugs.filter((s) => validSlugs.has(s));
  } catch (error) {
    console.error("[workflow-planner] LLM toolkit selection failed:", error);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Dynamic Composio tool fetching (per-step search + URL-derived toolkits)
// ---------------------------------------------------------------------------

async function fetchComposioTools(args: {
  processId: string;
  entityId?: string;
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
            args.entityId ?? args.processId,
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

  return prioritizeToolsForPlanning(results, args.searchQuery, args.toolkitSlugs);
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

const PLANNING_NOISE_PATTERNS = [
  /\bnew tab\b/i,
  /\bchrome tab\b/i,
  /\bswitch to .*tab\b/i,
  /\bswitched to\b/i,
  /\btab bar\b/i,
  /\bautocomplete suggestion\b/i,
  /\bclose button\b/i,
  /\bbrowser back\b/i,
  /\bstop recording\b/i,
];

function normalizeOrdinalText(value: string) {
  return value
    .toLowerCase()
    .replace(/\b(first|second|third|fourth|fifth|\d+(st|nd|rd|th))\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isUiNoiseStep(step: WorkflowStep) {
  if (step.kind.trim().toLowerCase() === "switch tab") return true;

  const blob = [
    step.kind,
    step.title ?? "",
    step.description,
    step.target ?? "",
    step.uiAction ?? "",
  ]
    .join(" ")
    .toLowerCase();

  return PLANNING_NOISE_PATTERNS.some((pattern) => pattern.test(blob));
}

function areSimilarPlanningSteps(a: WorkflowStep, b: WorkflowStep) {
  const aKey = normalizeOrdinalText(
    `${a.kind} ${a.title ?? ""} ${a.description} ${a.intent ?? ""}`
  );
  const bKey = normalizeOrdinalText(
    `${b.kind} ${b.title ?? ""} ${b.description} ${b.intent ?? ""}`
  );
  if (!aKey || !bKey) return false;
  if (aKey === bKey) return true;
  if (aKey.includes(bKey) || bKey.includes(aKey)) return true;

  const aTokens = new Set(aKey.split(/\s+/).filter(Boolean));
  const bTokens = new Set(bKey.split(/\s+/).filter(Boolean));
  if (aTokens.size === 0 || bTokens.size === 0) return false;
  let overlap = 0;
  for (const token of aTokens) {
    if (bTokens.has(token)) overlap += 1;
  }
  const ratio = overlap / Math.max(aTokens.size, bTokens.size);
  return ratio >= 0.75;
}

function isTemporallyCloseDuplicate(previous: WorkflowStep, next: WorkflowStep) {
  if (previous.kind.trim().toLowerCase() !== next.kind.trim().toLowerCase()) {
    return false;
  }
  const deltaMs = Math.abs(next.startMs - previous.startMs);
  if (deltaMs > 200) return false;
  return areSimilarPlanningSteps(previous, next);
}

function buildPlanningSignals(summarySteps: WorkflowStep[]) {
  const cleaned: WorkflowStep[] = [];

  for (const step of summarySteps) {
    if (isUiNoiseStep(step)) continue;

    const previous = cleaned[cleaned.length - 1];
    if (previous && isTemporallyCloseDuplicate(previous, step)) {
      continue;
    }

    cleaned.push(step);
  }

  return cleaned.slice(0, 20);
}

function buildRepeatHints(summarySteps: WorkflowStep[]) {
  const counts = new Map<string, number>();
  for (const step of summarySteps) {
    const key = normalizeOrdinalText(step.title || step.description || step.kind);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .filter(([, count]) => count >= 2)
    .slice(0, 6)
    .map(([key, count]) => ({ action: key, occurrences: count }));
}

function hasExplicitWebSearchIntent(query: string) {
  const normalized = query.toLowerCase();
  return [
    "web search",
    "search the web",
    "google.com",
    "bing.com",
    "duckduckgo",
    "crawl",
    "scrape",
    "extract from url",
    "serp",
  ].some((token) => normalized.includes(token));
}

function hasGenericContentKeyword(query: string) {
  const normalized = query.toLowerCase();
  return [
    "search",
    "read",
    "content",
    "article",
    "headline",
    "url",
    "website",
    "webpage",
    "news",
  ].some((token) => normalized.includes(token));
}

function isServiceSpecificToolkitSlug(slug: string | null) {
  const normalized = (slug || "").toLowerCase();
  if (!normalized) return false;
  return ![
    "tavily",
    "composio_search",
    "firecrawl",
    "exa",
    "serpapi",
    "browser",
    "web",
  ].includes(normalized);
}

function scoreToolForPlanning(
  tool: PlannerTool,
  searchQuery: string,
  toolkitSlugSet: Set<string>
) {
  const toolkit = (tool.toolkitSlug || "").toLowerCase();
  const text = `${tool.slug} ${tool.name} ${tool.description}`.toLowerCase();
  const hasServiceSpecificContext = Array.from(toolkitSlugSet).some((slug) =>
    isServiceSpecificToolkitSlug(slug)
  );
  const explicitWebSearchIntent = hasExplicitWebSearchIntent(searchQuery);
  const genericContentIntent = hasGenericContentKeyword(searchQuery);
  let score = 0;

  if (explicitWebSearchIntent) {
    if (toolkit === "tavily") {
      score += 120;
      if (hasServiceSpecificContext) score -= 40;
    }
    if (toolkit === "composio_search" || toolkit === "firecrawl" || toolkit === "exa") {
      score += 70;
    }
    if (
      text.includes("search") ||
      text.includes("extract") ||
      text.includes("fetch") ||
      text.includes("scrape") ||
      text.includes("crawl") ||
      text.includes("content")
    ) {
      score += 35;
    }
  } else if (genericContentIntent) {
    if (toolkit === "tavily") {
      score += hasServiceSpecificContext ? 10 : 30;
    }
    if (toolkit === "composio_search" || toolkit === "firecrawl" || toolkit === "exa") {
      score += 20;
    }
    if (
      text.includes("search") ||
      text.includes("extract") ||
      text.includes("fetch") ||
      text.includes("content")
    ) {
      score += 15;
    }
  }

  if (hasServiceSpecificContext && isServiceSpecificToolkitSlug(toolkit)) {
    score += 40;
  }

  for (const slug of toolkitSlugSet) {
    if (toolkit === slug.toLowerCase()) {
      score += 25;
    }
  }

  return score;
}

function prioritizeToolsForPlanning(
  tools: PlannerTool[],
  searchQuery: string,
  toolkitSlugs: Iterable<string> = []
) {
  const toolkitSlugSet = new Set(
    Array.from(toolkitSlugs)
      .map((slug) => slug.toLowerCase())
      .filter(Boolean)
  );

  return tools
    .map((tool, index) => ({
      tool,
      index,
      score: scoreToolForPlanning(tool, searchQuery, toolkitSlugSet),
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.index - b.index;
    })
    .map((entry) => entry.tool);
}

function createLinearEdges(
  nodes: GeneratedWorkflowModel["nodes"]
): GeneratedWorkflowModel["edges"] {
  return nodes.slice(1).map((node, index) => ({
    id: `edge-${nodes[index].id}-${node.id}`,
    source: nodes[index].id,
    target: node.id,
    kind: "sequence",
  }));
}

function normalizeLoopGroup(value: string | null | undefined) {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed || null;
}

type LoopRegionCandidate = {
  loopGroup: string;
  start: number;
  blockSize: number;
  reason: string;
};

function findAllLoopRegions(loopGroups: Array<string | null>): LoopRegionCandidate[] {
  const candidates: LoopRegionCandidate[] = [];
  for (let index = 0; index < loopGroups.length; index += 1) {
    const loopGroup = normalizeLoopGroup(loopGroups[index]);
    if (!loopGroup) continue;

    let end = index + 1;
    while (end < loopGroups.length && normalizeLoopGroup(loopGroups[end]) === loopGroup) {
      end += 1;
    }

    candidates.push({
      loopGroup,
      start: index,
      blockSize: Math.max(1, end - index),
      reason: `LLM marked loop group "${loopGroup}".`,
    });
    index = end - 1;
  }
  return candidates;
}

function makeUniqueNodeId(base: string, existingIds: Set<string>) {
  if (!existingIds.has(base)) return base;
  let counter = 2;
  while (existingIds.has(`${base}-${counter}`)) {
    counter += 1;
  }
  return `${base}-${counter}`;
}

function buildLoopAwareGraph(args: {
  nodes: GeneratedWorkflowModel["nodes"];
  variables: GeneratedWorkflowModel["variables"];
  loopGroups: Array<string | null>;
}) {
  const candidates = findAllLoopRegions(args.loopGroups);

  if (candidates.length === 0) {
    return {
      nodes: args.nodes,
      edges: createLinearEdges(args.nodes),
      variables: args.variables,
      reason: null as string | null,
    };
  }

  const existingIds = new Set(args.nodes.map((node) => node.id));
  type GraphSegment =
    | { type: "linear"; nodes: GeneratedWorkflowModel["nodes"] }
    | {
        type: "loop";
        loopNode: GeneratedWorkflowModel["nodes"][number];
        blockNodes: GeneratedWorkflowModel["nodes"];
      };

  const segments: GraphSegment[] = [];
  let cursor = 0;
  const loopNodes: GeneratedWorkflowModel["nodes"][number][] = [];

  for (const candidate of candidates) {
    const blockStart = candidate.start;
    const blockEndExclusive = Math.min(
      args.nodes.length,
      candidate.start + candidate.blockSize
    );
    if (cursor < blockStart) {
      segments.push({
        type: "linear",
        nodes: args.nodes.slice(cursor, blockStart),
      });
    }

    const loopNodeId = makeUniqueNodeId(
      `loop-${candidate.start + 1}`,
      existingIds
    );
    existingIds.add(loopNodeId);
    const loopNode: GeneratedWorkflowModel["nodes"][number] = {
      id: loopNodeId,
      type: "control",
      nodeType: "loop_for_each",
      title: "For each item",
      description: "Repeat this block for each item in a list.",
      toolId: null,
      toolLogo: null,
      actionId: null,
      defaults: {},
      requiredInputs: ["items"],
      unresolvedInputs: ["items"],
      control: {
        sourceExpression: `{{${loopNodeId}.items}}`,
        itemAlias: "item",
        maxIterations: 100,
      },
    };

    const blockNodes = args.nodes.slice(blockStart, blockEndExclusive);
    segments.push({
      type: "loop",
      loopNode,
      blockNodes,
    });
    loopNodes.push(loopNode);
    cursor = blockEndExclusive;
  }

  if (cursor < args.nodes.length) {
    segments.push({
      type: "linear",
      nodes: args.nodes.slice(cursor),
    });
  }

  const needsTerminalEndNode =
    segments.length > 0 && segments[segments.length - 1]?.type === "loop";
  let endNode: GeneratedWorkflowModel["nodes"][number] | null = null;
  if (needsTerminalEndNode) {
    const endNodeId = makeUniqueNodeId("end-1", existingIds);
    existingIds.add(endNodeId);
    endNode = {
      id: endNodeId,
      type: "control",
      nodeType: "end",
      title: "End",
      description: "Workflow complete.",
      toolId: null,
      toolLogo: null,
      actionId: null,
      defaults: {},
      requiredInputs: [],
      unresolvedInputs: [],
    };
    segments.push({ type: "linear", nodes: [endNode] });
  }

  const nodes: GeneratedWorkflowModel["nodes"] = [];
  for (const segment of segments) {
    if (segment.type === "linear") {
      nodes.push(...segment.nodes);
    } else {
      nodes.push(segment.loopNode, ...segment.blockNodes);
    }
  }

  const edges: GeneratedWorkflowModel["edges"] = [];
  const pushEdge = (
    source: string,
    target: string,
    kind: GeneratedWorkflowModel["edges"][number]["kind"],
    label?: string
  ) => {
    edges.push({
      id: `edge-${source}-${target}-${kind || "sequence"}`,
      source,
      target,
      kind,
      label,
    });
  };

  const getSegmentEntryId = (segment: GraphSegment) => {
    if (segment.type === "linear") return segment.nodes[0]?.id ?? null;
    return segment.loopNode.id;
  };
  const getSegmentExitId = (segment: GraphSegment) => {
    if (segment.type === "linear") {
      return segment.nodes[segment.nodes.length - 1]?.id ?? null;
    }
    return segment.loopNode.id;
  };
  const findNextEntryId = (startIndex: number) => {
    for (let index = startIndex; index < segments.length; index += 1) {
      const entry = getSegmentEntryId(segments[index]);
      if (entry) return entry;
    }
    return null;
  };

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const nextEntryId = findNextEntryId(index + 1);
    if (segment.type === "linear") {
      for (let i = 1; i < segment.nodes.length; i += 1) {
        pushEdge(segment.nodes[i - 1].id, segment.nodes[i].id, "sequence");
      }
      const exitId = getSegmentExitId(segment);
      if (exitId && nextEntryId) {
        pushEdge(exitId, nextEntryId, "sequence");
      }
      continue;
    }

    const firstBlockNode = segment.blockNodes[0];
    const lastBlockNode = segment.blockNodes[segment.blockNodes.length - 1];
    if (firstBlockNode) {
      pushEdge(segment.loopNode.id, firstBlockNode.id, "loop_body", "for each");
    }
    for (let i = 1; i < segment.blockNodes.length; i += 1) {
      pushEdge(segment.blockNodes[i - 1].id, segment.blockNodes[i].id, "sequence");
    }
    if (lastBlockNode) {
      pushEdge(lastBlockNode.id, segment.loopNode.id, "loop_next", "next");
    }
    if (nextEntryId) {
      pushEdge(segment.loopNode.id, nextEntryId, "loop_done", "done");
    }
  }

  const variables = args.variables.concat(
    loopNodes.map((loopNode) => ({
      key: `${loopNode.id}.items`,
      valueType: "array",
      required: true,
      source: "expression" as const,
      scope: `loop:${loopNode.id}` as const,
      defaultValue: null,
      expression: "{{workflow.items}}",
    }))
  );

  return {
    nodes,
    edges,
    variables,
    reason: candidates.map((candidate) => candidate.reason).join(" "),
  };
}

function upsertVariable(
  variables: GeneratedWorkflowModel["variables"],
  next: GeneratedWorkflowModel["variables"][number]
) {
  const existingIndex = variables.findIndex((variable) => variable.key === next.key);
  if (existingIndex >= 0) {
    variables[existingIndex] = next;
    return;
  }
  variables.push(next);
}

function resolveTargetNodeId(
  targetNodeId: string,
  nodeIdSet: Set<string>,
  totalNodeCount: number
) {
  const trimmed = targetNodeId.trim();
  if (!trimmed) return null;
  if (nodeIdSet.has(trimmed)) return trimmed;

  const nodeMatch = trimmed.match(/node-(\d+)/i);
  if (nodeMatch) {
    const nodeId = `node-${nodeMatch[1]}`;
    if (nodeIdSet.has(nodeId)) return nodeId;
  }

  if (/^\d+$/.test(trimmed)) {
    const numeric = Number.parseInt(trimmed, 10);
    if (Number.isFinite(numeric)) {
      const oneBased = `node-${numeric}`;
      if (numeric >= 1 && numeric <= totalNodeCount && nodeIdSet.has(oneBased)) {
        return oneBased;
      }
      const zeroBased = `node-${numeric + 1}`;
      if (numeric >= 0 && numeric < totalNodeCount && nodeIdSet.has(zeroBased)) {
        return zeroBased;
      }
    }
  }

  const fallbackDigits = trimmed.match(/(\d+)/);
  if (fallbackDigits) {
    const nodeId = `node-${fallbackDigits[1]}`;
    if (nodeIdSet.has(nodeId)) return nodeId;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Main planner
// ---------------------------------------------------------------------------

export async function planGeneratedWorkflow({
  processId,
  entityId,
  payload,
  fetchTools = fetchComposioTools,
  now = new Date(),
}: PlanGeneratedWorkflowOptions): Promise<GeneratedWorkflowModel> {
  const summarySteps = buildWorkflowSteps(payload, 20);
  const heuristicPlanningSignals = buildPlanningSignals(summarySteps);
  const apiKey = process.env.AI_GATEWAY_API_KEY;
  const compactRecording = buildCompactRecording(payload);
  const fullRecording = buildFullRecordingForIntent(payload);

  let intentSummary: IntentSummary | null = null;
  let intentSummaryError: string | null = null;

  if (apiKey) {
    try {
      const gateway = createGateway({ apiKey });
      const plannerModel = resolveWorkflowPlannerModel();
      const { object } = await generateObject({
        model: gateway(plannerModel),
        schema: intentSummarySchema,
        system: `You are an intent summarizer for browser recordings.

Goal:
- Identify the user's real business objective from the full recording.
- Return ONLY essential business actions needed to achieve that objective.

Always drop these as noise unless they directly carry data needed by another step:
- Tab switches and tab activations.
- Browser back/forward actions.
- Popup/modal dismissals.
- Stop recording actions.
- Autocomplete suggestion dismissals/selection mechanics.
- Address bar interactions and raw URL typing mechanics.
- Highlight/select text actions, unless the selected content is clearly copied/pasted into a later step.
- Navigations that only "get to a page" without doing the business action there.

Intent extraction rules:
- Merge navigation + action sequences into one intent step when they are part of one task.
  Example: open google.com + type query + click search => one step "Search Google for X".
- Preserve business actions like search, extract, summarize, write row, send message, create task, update CRM record.
- When the same action pattern repeats for different items, assign the SAME repeatGroup for ALL occurrences, even if the occurrences are separated by other steps.
- Include a confidence score (0-1) for each cleaned step reflecting certainty that the step is real business intent and not UI noise.`,
        prompt: `## Full Recording Events
${fullRecording}

## Existing Step Summary
${JSON.stringify(summarySteps, null, 2)}`,
        temperature: 0,
        maxOutputTokens: 3072,
      });
      intentSummary = {
        goal: object.goal,
        cleanedSteps: object.cleanedSteps.map((step) => ({
          title: step.title,
          description: step.description,
          intent: step.intent,
          repeatGroup: normalizeLoopGroup(step.repeatGroup),
          confidence: step.confidence,
        })),
        assumptions: object.assumptions,
        droppedNoise: object.droppedNoise,
      };
    } catch (error) {
      intentSummaryError =
        error instanceof Error ? error.message : "Intent summarization failed.";
    }
  }

  const intentSignals: PlanningSignal[] = intentSummary
    ? intentSummary.cleanedSteps.map((step) => ({
        kind: "Intent",
        title: step.title,
        description: step.description,
        intent: step.intent,
        target: undefined,
        pageUrl: undefined,
      }))
    : [];
  const planningSignals = intentSignals.length > 0 ? intentSignals : heuristicPlanningSignals;
  const repeatHints = intentSummary
    ? intentSummary.cleanedSteps
        .filter((step) => normalizeLoopGroup(step.repeatGroup))
        .map((step) => ({
          action: step.title,
          repeatGroup: normalizeLoopGroup(step.repeatGroup),
        }))
    : buildRepeatHints(summarySteps);
  const semanticActionCount = payload.trace?.semanticActions.length ?? 0;
  const deterministicPlanStepCount =
    payload.trace?.deterministicPlan?.steps.length ?? 0;
  const detectedTools = await detectToolsForProcess(payload);

  // Dynamic toolkit discovery: URLs + LLM intent analysis
  const urls = collectProcessUrls(payload);
  const urlSlugs = await deriveToolkitSlugsFromUrls(urls);
  const intentSlugs = apiKey
    ? await deriveToolkitSlugsWithLLM(
        summarySteps.map((s) => s.description),
        apiKey,
      )
    : [];
  const toolkitSlugs = Array.from(new Set([...urlSlugs, ...intentSlugs]));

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

  const searchQuery = (planningSignals.length > 0 ? planningSignals : summarySteps)
    .map((step) => step.description)
    .join(" ")
    .slice(0, 800);

  // Fetch all available tools from Composio (dynamic discovery)
  let allTools: PlannerTool[] = [];
  let toolSearchError: string | null = null;
  try {
    allTools = await fetchTools({
      processId,
      entityId,
      payload,
      toolkitSlugs,
      searchQuery,
    });
  } catch (error) {
    toolSearchError =
      error instanceof Error ? error.message : "Tool search failed.";
  }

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

  // Single LLM call to plan the entire workflow
  let plannedSteps: PlannedStep[] = [];
  let llmError: string | null = null;

  if (apiKey && allTools.length > 0) {
    try {
      const gateway = createGateway({ apiKey });
      const plannerModel = resolveWorkflowPlannerModel();
      const { object } = await generateObject({
        model: gateway(plannerModel),
        schema: workflowPlanSchema,
        system: `You are a workflow planner. Given a full browser recording (sequence of user actions) and a catalog of API tools, produce a workflow that reproduces what the user did via API calls.

Rules:
- Output 3-15 steps that map the user's actions to API tool calls.
- Each step should pick the BEST matching tool from the catalog (by index). Use -1 only if no tool fits.
- For each step, infer as many input parameter values as possible from the recording data (URLs visited, text typed, buttons clicked, page titles, etc.).
- Collapse rapid sequences (e.g. multiple keystrokes) into a single step.
- If multiple contiguous steps should run for each item in a list, assign a shared non-empty "loopGroup" id on those steps.
- Use page titles and domains for context, not raw selectors.
- For the "inputs" field, use the tool's input parameter names as keys and fill in values from the recording.
- Only include input values you can confidently infer from the recording. Do not guess.
- When this step's output is needed by a later step's input, emit outputBindings.
  Each outputBinding must include: sourceField, targetNodeId, targetField.
  Example: a search step emits URLs, and an extraction step needs a URL input.
  In that case, bind search result URL output to the extractor URL input.

Common action-to-tool mapping hints (do not hardcode specific actions):
- Pick the most appropriate tool for each action.
- For web search, prefer dedicated search tools.
- For app-specific actions (Gmail, Notion, Slack, Sheets, LinkedIn, etc.), prefer native app/toolkit actions over generic web scraping/search tools.
- For document writing intent, prioritize tools whose names/descriptions indicate create/update/insert text in documents.
- For spreadsheet writing intent, prioritize tools whose names/descriptions indicate add row/update cell/create sheet/table behavior.
- Only choose tools that actually exist in the provided catalog. If no suitable tool exists, return toolIndex -1.

Output quality:
- Prefer intent-level steps over low-level UI replay.
- Minimize unresolved required inputs by selecting tools whose required parameters can be inferred from the recording.
- Wire step outputs to downstream inputs using outputBindings whenever data flow is required.`,
        prompt: `## Browser Recording Events
${compactRecording}

## Intent Summarizer Output
${JSON.stringify(intentSummary, null, 2)}

## Cleaned Intent Outline (noise removed)
${JSON.stringify(
  planningSignals.map((step) => ({
    kind: step.kind,
    title: step.title ?? null,
    description: step.description,
    intent: step.intent ?? null,
    target: step.target ?? null,
    pageUrl: step.pageUrl ?? null,
  })),
  null,
  2
)}

## Repeatability Hints
${JSON.stringify(repeatHints, null, 2)}

## Available API Tools
${JSON.stringify(toolCatalog, null, 2)}`,
        temperature: 0,
        maxOutputTokens: 4096,
      });
      plannedSteps = object.steps.map((step) => ({
        title: step.title,
        description: step.description,
        toolIndex: step.toolIndex,
        inputs: step.inputs,
        loopGroup: normalizeLoopGroup(step.loopGroup),
        outputBindings: step.outputBindings,
      }));
    } catch (error) {
      llmError = error instanceof Error ? error.message : "LLM planning call failed.";
    }
  } else if (!apiKey) {
    llmError = "AI_GATEWAY_API_KEY is not configured.";
  }

  // Fallback: if LLM call failed or no tools, build nodes from summary steps
  if (plannedSteps.length === 0) {
    const fallbackSource = planningSignals.length > 0 ? planningSignals : summarySteps;
    plannedSteps = fallbackSource.map((step) => ({
      title: step.title || step.kind,
      description: step.description,
      toolIndex: -1,
      inputs: {},
      loopGroup: null,
      outputBindings: undefined,
    }));
  }

  const nodes: GeneratedWorkflowModel["nodes"] = [];
  const variables: GeneratedWorkflowModel["variables"] = [];
  const loopGroups: Array<string | null> = [];
  const nodeInputSchemaById = new Map<
    string,
    { required: string[]; properties: Record<string, unknown> }
  >();
  const outputBindingsToApply: Array<{
    sourceNodeId: string;
    outputBindings: OutputBinding[];
  }> = [];

  for (let index = 0; index < plannedSteps.length; index += 1) {
    const planned = plannedSteps[index];
    const nodeId = `node-${index + 1}`;
    const selectedTool =
      planned.toolIndex >= 0 && planned.toolIndex < allTools.length
        ? allTools[planned.toolIndex]
        : null;

    if (planned.outputBindings && planned.outputBindings.length > 0) {
      outputBindingsToApply.push({
        sourceNodeId: nodeId,
        outputBindings: planned.outputBindings,
      });
    }

    if (!selectedTool) {
      nodes.push({
        id: nodeId,
        type: "tool",
        nodeType: "action",
        title: planned.title,
        description: planned.description,
        toolId: null,
        toolLogo: null,
        actionId: null,
        defaults: planned.inputs,
        requiredInputs: ["tool_selection"],
        unresolvedInputs: ["tool_selection"],
        outputBindings:
          planned.outputBindings && planned.outputBindings.length > 0
            ? planned.outputBindings
            : undefined,
      });
      upsertVariable(variables, {
        key: `${nodeId}.tool_selection`,
        valueType: "string",
        required: true,
        source: "tool_schema",
        scope: `node:${nodeId}`,
        defaultValue: null,
      });
      nodeInputSchemaById.set(nodeId, { required: ["tool_selection"], properties: {} });
      loopGroups.push(planned.loopGroup ?? null);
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
        upsertVariable(variables, {
          key: `${nodeId}.${key}`,
          valueType: inferValueType(
            isRecord(properties[key]) ? properties[key] : {}
          ),
          required: required.includes(key),
          source: "recording",
          scope: `node:${nodeId}`,
          defaultValue: value,
        });
      }
    }

    const signalSource = planningSignals[index] ?? summarySteps[index];

    // Check for remaining required inputs the LLM didn't fill.
    for (const key of required) {
      if (key in defaults) continue;
      const inferred = inferDefaultValue({
        key,
        property: properties[key],
        stepDescription: planned.description,
        fallbackUrl: signalSource?.pageUrl ?? null,
      });
      if (inferred) {
        defaults[key] = inferred.value;
        upsertVariable(variables, {
          key: `${nodeId}.${key}`,
          valueType: inferValueType(
            isRecord(properties[key]) ? properties[key] : {}
          ),
          required: true,
          source: inferred.source,
          scope: `node:${nodeId}`,
          defaultValue: inferred.value,
        });
        continue;
      }

      unresolvedInputs.push(key);
      upsertVariable(variables, {
        key: `${nodeId}.${key}`,
        valueType: inferValueType(
          isRecord(properties[key]) ? properties[key] : {}
        ),
        required: true,
        source: "tool_schema",
        scope: `node:${nodeId}`,
        defaultValue: null,
      });
    }

    nodes.push({
      id: nodeId,
      type: "tool",
      nodeType: "action",
      title: planned.title,
      description: planned.description,
      toolId: selectedTool.toolkitSlug,
      toolLogo: null,
      actionId: selectedTool.slug,
      defaults,
      requiredInputs: required,
      unresolvedInputs,
      outputBindings:
        planned.outputBindings && planned.outputBindings.length > 0
          ? planned.outputBindings
          : undefined,
    });
    nodeInputSchemaById.set(nodeId, { required, properties });
    loopGroups.push(planned.loopGroup ?? null);
  }

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const nodeIdSet = new Set(nodeById.keys());
  for (const bindingGroup of outputBindingsToApply) {
    for (const binding of bindingGroup.outputBindings) {
      const sourceField = binding.sourceField.trim();
      const targetField = binding.targetField.trim();
      if (!sourceField || !targetField) continue;
      const targetNodeId = resolveTargetNodeId(
        binding.targetNodeId,
        nodeIdSet,
        nodes.length
      );
      if (!targetNodeId) continue;
      const targetNode = nodeById.get(targetNodeId);
      if (!targetNode) continue;
      const expression = `{{${bindingGroup.sourceNodeId}.result.${sourceField}}}`;
      targetNode.defaults[targetField] = expression;
      targetNode.unresolvedInputs = targetNode.unresolvedInputs.filter(
        (input) => input !== targetField
      );

      const schema = nodeInputSchemaById.get(targetNodeId) ?? {
        required: [],
        properties: {},
      };
      upsertVariable(variables, {
        key: `${targetNodeId}.${targetField}`,
        valueType: inferValueType(
          isRecord(schema.properties[targetField]) ? schema.properties[targetField] : {}
        ),
        required: schema.required.includes(targetField),
        source: "expression",
        scope: `node:${targetNodeId}`,
        defaultValue: expression,
        expression,
      });
    }
  }

  // Populate toolLogo from cached Composio toolkit metadata
  try {
    const cachedToolkits = await getToolkits();
    const logoBySlug = new Map(
      cachedToolkits.filter((t) => t.logo).map((t) => [t.slug, t.logo])
    );
    for (const node of nodes) {
      if (node.toolId && logoBySlug.has(node.toolId)) {
        node.toolLogo = logoBySlug.get(node.toolId) ?? null;
      }
    }
  } catch {
    // Toolkit cache miss is non-fatal; logos stay null
  }

  const loopAwareGraph = buildLoopAwareGraph({
    nodes,
    variables,
    loopGroups,
  });
  const validation = validateGeneratedWorkflowModel({
    version: "1.0",
    engine: "composio-vercel-ai-sdk",
    status: "draft",
    generatedAt: now.toISOString(),
    nodes: loopAwareGraph.nodes,
    edges: loopAwareGraph.edges,
    variables: loopAwareGraph.variables,
    unresolvedVariables: [],
    metadata: {
      reason: "",
      deterministicPlanStepCount,
      semanticActionCount,
      toolCandidates: detectedTools.map((tool) => tool.id),
    },
  });

  const unresolvedVariables = validation.unresolvedVariables;
  const mappedNodeCount = loopAwareGraph.nodes.filter(
    (node) => node.nodeType === "action" && Boolean(node.actionId)
  ).length;

  const hasValidationErrors = validation.errors.length > 0;
  const hasValidationWarnings = validation.warnings.length > 0;
  const status: GeneratedWorkflowModel["status"] =
    mappedNodeCount === 0 || hasValidationErrors
      ? "not_configured"
      : unresolvedVariables.length > 0
        ? "draft"
        : "ready";

  const reasonParts: string[] = [];
  if (loopAwareGraph.reason) reasonParts.push(loopAwareGraph.reason);
  if (intentSummaryError) reasonParts.push(`Intent summary: ${intentSummaryError}`);
  if (intentSummary?.assumptions.length) {
    reasonParts.push(`Assumptions: ${intentSummary.assumptions.join(" ")}`);
  }
  if (llmError) reasonParts.push(`LLM: ${llmError}`);
  if (toolSearchError) reasonParts.push(`Tool search: ${toolSearchError}`);
  if (hasValidationErrors) reasonParts.push(`Validation errors: ${validation.errors.join(" ")}`);
  if (hasValidationWarnings) reasonParts.push(`Validation warnings: ${validation.warnings.join(" ")}`);

  const fallbackReason =
    mappedNodeCount === 0
      ? "No matching Composio tools found for the current recording."
      : unresolvedVariables.length > 0
        ? "Generated workflow draft created with unresolved required inputs."
        : "Generated workflow is ready for execution.";

  const reason = reasonParts.length > 0 ? reasonParts.join(" ") : fallbackReason;

  return {
    version: "1.0",
    engine: "composio-vercel-ai-sdk",
    status,
    generatedAt: now.toISOString(),
    nodes: loopAwareGraph.nodes,
    edges: loopAwareGraph.edges,
    variables: loopAwareGraph.variables,
    unresolvedVariables,
    metadata: {
      reason,
      deterministicPlanStepCount,
      semanticActionCount,
      toolCandidates: detectedTools.map((tool) => tool.id),
    },
  };
}

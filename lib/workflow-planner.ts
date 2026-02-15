import { generateObject } from "ai";
import { createGateway } from "@ai-sdk/gateway";
import { z } from "zod";
import {
  collectProcessUrls,
  buildWorkflowSteps,
  type WorkflowStep,
} from "@/lib/process-presenter";
import { deriveToolkitSlugsFromUrls, detectToolsForProcess } from "@/lib/tools";
import type { ProcessPayload, ProcessActivity } from "@/lib/process-store";
import {
  validateGeneratedWorkflowModel,
  type GeneratedWorkflowModel,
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
  payload: ProcessPayload;
  fetchTools?: (args: {
    processId: string;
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
});

const workflowPlanSchema = z.object({
  steps: z
    .array(plannedNodeSchema)
    .min(1)
    .max(20)
    .describe(
      "Ordered list of workflow steps that reproduce the recorded user actions via API tools (maximum 20 steps)."
    ),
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

  return prioritizeToolsForPlanning(results, args.searchQuery);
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

function buildPlanningSignals(summarySteps: WorkflowStep[]) {
  const cleaned: WorkflowStep[] = [];

  for (const step of summarySteps) {
    if (isUiNoiseStep(step)) continue;

    const previous = cleaned[cleaned.length - 1];
    if (previous) {
      const prevKey = normalizeOrdinalText(
        `${previous.kind} ${previous.title ?? ""} ${previous.description} ${previous.intent ?? ""}`
      );
      const nextKey = normalizeOrdinalText(
        `${step.kind} ${step.title ?? ""} ${step.description} ${step.intent ?? ""}`
      );
      if (prevKey && nextKey && prevKey === nextKey) continue;
    }

    cleaned.push(step);
  }

  return cleaned.slice(0, 12);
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

function hasNetworkContentIntent(query: string) {
  const normalized = query.toLowerCase();
  return [
    "web",
    "website",
    "url",
    "article",
    "headline",
    "content",
    "search",
    "crawl",
    "scrape",
    "extract",
    "read",
    "news",
  ].some((token) => normalized.includes(token));
}

function scoreToolForPlanning(tool: PlannerTool, searchQuery: string) {
  const toolkit = (tool.toolkitSlug || "").toLowerCase();
  const text = `${tool.slug} ${tool.name} ${tool.description}`.toLowerCase();
  let score = 0;

  if (hasNetworkContentIntent(searchQuery)) {
    if (toolkit === "tavily") score += 120;
    if (toolkit === "composio_search" || toolkit === "firecrawl" || toolkit === "exa") {
      score += 50;
    }
    if (
      text.includes("search") ||
      text.includes("extract") ||
      text.includes("fetch") ||
      text.includes("scrape") ||
      text.includes("crawl") ||
      text.includes("content")
    ) {
      score += 30;
    }
  }

  return score;
}

function prioritizeToolsForPlanning(tools: PlannerTool[], searchQuery: string) {
  return tools
    .map((tool, index) => ({
      tool,
      index,
      score: scoreToolForPlanning(tool, searchQuery),
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.index - b.index;
    })
    .map((entry) => entry.tool);
}

type IntentProfile = {
  hasSearchIntent: boolean;
  hasExtractionIntent: boolean;
  hasSpreadsheetIntent: boolean;
  likelyRepeatedDataEntry: boolean;
};

function buildIntentProfile(signals: PlanningSignal[]): IntentProfile {
  const blob = signals
    .map((step) =>
      [
        step.kind,
        step.title ?? "",
        step.description,
        step.intent ?? "",
        step.target ?? "",
        step.pageUrl ?? "",
      ].join(" ")
    )
    .join(" ")
    .toLowerCase();

  const hasSearchIntent =
    /\b(search|query|google search|find results|lookup)\b/.test(blob) ||
    /google\.com\/search/.test(blob);
  const hasExtractionIntent =
    /\b(copy|highlight|extract|select text|scrape|read content)\b/.test(blob) ||
    /architecturalplants|linkedin|article|headline/.test(blob);
  const hasSpreadsheetIntent =
    /\b(spreadsheet|sheet|cell|row|column|paste|append)\b/.test(blob) ||
    /docs\.google\.com\/spreadsheets/.test(blob);
  const likelyRepeatedDataEntry =
    /\b(second|third|next)\b/.test(blob) ||
    (blob.match(/\bpaste\b/g) ?? []).length >= 2 ||
    (blob.match(/\bcopy\b/g) ?? []).length >= 2;

  return {
    hasSearchIntent,
    hasExtractionIntent,
    hasSpreadsheetIntent,
    likelyRepeatedDataEntry,
  };
}

function getPlannedToolText(step: PlannedStep, tools: PlannerTool[]) {
  const selectedTool =
    step.toolIndex >= 0 && step.toolIndex < tools.length ? tools[step.toolIndex] : null;
  if (!selectedTool) return "";
  return `${selectedTool.toolkitSlug ?? ""} ${selectedTool.slug} ${selectedTool.name} ${selectedTool.description}`.toLowerCase();
}

function getAvailableToolText(tools: PlannerTool[]) {
  return tools
    .map((tool) => `${tool.toolkitSlug ?? ""} ${tool.slug} ${tool.name} ${tool.description}`.toLowerCase())
    .join(" ");
}

function isPlanTooCompressed(args: {
  plannedSteps: PlannedStep[];
  tools: PlannerTool[];
  profile: IntentProfile;
}) {
  const { plannedSteps, tools, profile } = args;
  const toolText = plannedSteps.map((step) => getPlannedToolText(step, tools)).join(" ");
  const availableToolText = getAvailableToolText(tools);

  const hasAvailableSearchTool = /\b(search|query|find|lookup)\b/.test(availableToolText);
  const hasAvailableExtractTool = /\b(extract|scrape|crawl|read|fetch|content)\b/.test(
    availableToolText
  );

  const hasSearchCoverage = /\b(search|query|find|lookup)\b/.test(toolText);
  const hasExtractCoverage = /\b(extract|scrape|crawl|read|fetch|content)\b/.test(toolText);
  const hasSpreadsheetCoverage =
    /\b(sheet|spreadsheet|row|cell|column)\b/.test(toolText) ||
    /\bgooglesheets\b/.test(toolText);
  const hasLoopTag = plannedSteps.some((step) => Boolean(normalizeLoopGroup(step.loopGroup)));

  const missingSearch = profile.hasSearchIntent && hasAvailableSearchTool && !hasSearchCoverage;
  const missingExtract =
    profile.hasExtractionIntent && hasAvailableExtractTool && !hasExtractCoverage;
  const missingSheet = profile.hasSpreadsheetIntent && !hasSpreadsheetCoverage;
  const missingLoopHint = profile.likelyRepeatedDataEntry && !hasLoopTag;
  const overlyShortForMultiPhase =
    plannedSteps.length <= 3 &&
    (profile.hasSearchIntent || profile.hasExtractionIntent) &&
    !hasLoopTag;

  return {
    compressed:
      missingSearch ||
      missingExtract ||
      missingSheet ||
      missingLoopHint ||
      overlyShortForMultiPhase,
    reasonParts: [
      missingSearch ? "missing search/discovery step coverage" : null,
      missingExtract ? "missing extraction/read-content coverage" : null,
      missingSheet ? "missing spreadsheet write coverage" : null,
      missingLoopHint ? "missing loop grouping despite repeated data-entry intent" : null,
      overlyShortForMultiPhase ? "plan is too short for multi-phase recording intent" : null,
    ].filter((part): part is string => Boolean(part)),
  };
}

function findToolIndexByCapability(
  tools: PlannerTool[],
  capability: "search" | "extract"
) {
  const pattern =
    capability === "search"
      ? /\b(search|query|find|lookup)\b/
      : /\b(extract|scrape|crawl|read|fetch|content)\b/;
  return tools.findIndex((tool) =>
    pattern.test(`${tool.toolkitSlug ?? ""} ${tool.slug} ${tool.name} ${tool.description}`.toLowerCase())
  );
}

function hasStepCoverage(
  steps: PlannedStep[],
  tools: PlannerTool[],
  capability: "search" | "extract" | "spreadsheet"
) {
  const pattern =
    capability === "search"
      ? /\b(search|query|find|lookup)\b/
      : capability === "extract"
        ? /\b(extract|scrape|crawl|read|fetch|content)\b/
        : /\b(sheet|spreadsheet|row|cell|column|googlesheets)\b/;

  return steps.some((step) => pattern.test(getPlannedToolText(step, tools)));
}

function findFirstContentUrl(payload: ProcessPayload, planningSignals: PlanningSignal[]) {
  const signalUrl = planningSignals
    .map((step) => step.pageUrl ?? null)
    .find(
      (value): value is string =>
        Boolean(value) &&
        !value.includes("google.com/search") &&
        !value.includes("docs.google.com/spreadsheets") &&
        !value.includes("app.snappier.com")
    );
  if (signalUrl) return signalUrl;

  const urls = collectProcessUrls(payload);
  return (
    urls.find(
      (value) =>
        !value.includes("google.com/search") &&
        !value.includes("docs.google.com/spreadsheets") &&
        !value.includes("app.snappier.com")
    ) ?? null
  );
}

function enforceIntentCoverage(args: {
  plannedSteps: PlannedStep[];
  tools: PlannerTool[];
  profile: IntentProfile;
  payload: ProcessPayload;
  planningSignals: PlanningSignal[];
}): { steps: PlannedStep[]; repairReasons: string[] } {
  const { plannedSteps, tools, profile, payload, planningSignals } = args;
  const repaired = [...plannedSteps];
  const repairReasons: string[] = [];

  if (profile.hasSearchIntent && !hasStepCoverage(repaired, tools, "search")) {
    const searchToolIndex = findToolIndexByCapability(tools, "search");
    if (searchToolIndex >= 0) {
      const quoted = pickFirstQuotedValue(
        planningSignals.map((step) => step.description).join(" ")
      );
      repaired.unshift({
        title: "Search source content",
        description: "Search for the target source content on the web.",
        toolIndex: searchToolIndex,
        inputs: quoted ? { query: quoted } : {},
        loopGroup: null,
      });
      repairReasons.push("inserted missing search/discovery step");
    }
  }

  if (profile.hasExtractionIntent && !hasStepCoverage(repaired, tools, "extract")) {
    const extractToolIndex = findToolIndexByCapability(tools, "extract");
    if (extractToolIndex >= 0) {
      const spreadsheetIndex = repaired.findIndex((step) =>
        /\b(sheet|spreadsheet|row|cell|column|googlesheets)\b/.test(
          getPlannedToolText(step, tools)
        )
      );
      const loopGroup =
        (repaired.find((step) => normalizeLoopGroup(step.loopGroup))?.loopGroup ?? null) ||
        (profile.likelyRepeatedDataEntry ? "items" : null);
      const contentUrl = findFirstContentUrl(payload, planningSignals);
      const extractStep: PlannedStep = {
        title: "Extract source data",
        description: "Read and extract the item content from the source page.",
        toolIndex: extractToolIndex,
        inputs: contentUrl ? { urls: [contentUrl] } : {},
        loopGroup,
      };
      if (spreadsheetIndex >= 0) {
        repaired.splice(spreadsheetIndex, 0, extractStep);
      } else {
        repaired.push(extractStep);
      }
      repairReasons.push("inserted missing extraction/read-content step");
    }
  }

  return { steps: repaired, repairReasons };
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
  start: number;
  blockSize: number;
  reason: string;
};

function findLoopRegionFromLlmTags(loopGroups: Array<string | null>): LoopRegionCandidate | null {
  for (let index = 0; index < loopGroups.length; index += 1) {
    const loopGroup = normalizeLoopGroup(loopGroups[index]);
    if (!loopGroup) continue;

    let end = index + 1;
    while (end < loopGroups.length && normalizeLoopGroup(loopGroups[end]) === loopGroup) {
      end += 1;
    }

    return {
      start: index,
      blockSize: Math.max(1, end - index),
      reason: `LLM marked loop group "${loopGroup}".`,
    };
  }
  return null;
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
  const candidate = findLoopRegionFromLlmTags(args.loopGroups);

  if (!candidate) {
    return {
      nodes: args.nodes,
      edges: createLinearEdges(args.nodes),
      variables: args.variables,
      reason: null as string | null,
    };
  }

  const existingIds = new Set(args.nodes.map((node) => node.id));
  const loopNodeId = makeUniqueNodeId(`loop-${candidate.start + 1}`, existingIds);
  existingIds.add(loopNodeId);

  const start = candidate.start;
  const blockStart = start;
  const blockEndExclusive = start + candidate.blockSize;
  const repeatedEndExclusive = blockEndExclusive;

  const before = args.nodes.slice(0, blockStart);
  const block = args.nodes.slice(blockStart, blockEndExclusive);
  const after = args.nodes.slice(repeatedEndExclusive);

  const removedNodeIds = new Set<string>();

  const loopNode: GeneratedWorkflowModel["nodes"][number] = {
    id: loopNodeId,
    type: "control",
    nodeType: "loop_for_each",
    title: "For each item",
    description: "Repeat this block for each item in a list.",
    toolId: null,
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

  let endNode: GeneratedWorkflowModel["nodes"][number] | null = null;
  if (after.length === 0) {
    const endNodeId = makeUniqueNodeId("end-1", existingIds);
    endNode = {
      id: endNodeId,
      type: "control",
      nodeType: "end",
      title: "End",
      description: "Workflow complete.",
      toolId: null,
      actionId: null,
      defaults: {},
      requiredInputs: [],
      unresolvedInputs: [],
    };
  }

  const nodes: GeneratedWorkflowModel["nodes"] = [
    ...before,
    loopNode,
    ...block,
    ...after,
    ...(endNode ? [endNode] : []),
  ];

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

  for (let i = 1; i < before.length; i += 1) {
    pushEdge(before[i - 1].id, before[i].id, "sequence");
  }

  const firstBlockNode = block[0];
  const lastBlockNode = block[block.length - 1];
  if (before.length > 0) {
    pushEdge(before[before.length - 1].id, loopNode.id, "sequence");
  }
  if (firstBlockNode) {
    pushEdge(loopNode.id, firstBlockNode.id, "loop_body", "for each");
  }
  for (let i = 1; i < block.length; i += 1) {
    pushEdge(block[i - 1].id, block[i].id, "sequence");
  }
  if (lastBlockNode) {
    pushEdge(lastBlockNode.id, loopNode.id, "loop_next", "next");
  }

  const afterEntry = after[0] ?? endNode;
  if (afterEntry) {
    pushEdge(loopNode.id, afterEntry.id, "loop_done", "done");
  }

  for (let i = 1; i < after.length; i += 1) {
    pushEdge(after[i - 1].id, after[i].id, "sequence");
  }

  const variables = args.variables
    .filter((variable) => {
      if (removedNodeIds.size === 0) return true;
      for (const nodeId of removedNodeIds) {
        if (variable.key.startsWith(`${nodeId}.`)) return false;
        if (variable.scope === `node:${nodeId}`) return false;
      }
      return true;
    })
    .concat([
      {
        key: `${loopNode.id}.items`,
        valueType: "array",
        required: true,
        source: "expression",
        scope: `loop:${loopNode.id}`,
        defaultValue: null,
        expression: "{{workflow.items}}",
      },
    ]);

  return {
    nodes,
    edges,
    variables,
    reason: candidate.reason,
  };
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

Your job:
1) Read the entire event stream.
2) Remove low-level browser mechanics noise.
3) Produce an intent-first outline that preserves user goals and repeatable operations.

Do:
- Keep meaningful business actions (search query, open source page, extract data, write to sheet/doc).
- Merge micro-actions into single intent steps.
- Add repeatGroup when a repeated pattern should likely run in a loop.

Do not:
- Keep tab switching, raw "new tab", back button, popup dismissal, stop recording, or address-bar keystroke mechanics as standalone workflow steps unless they are core to the task goal.`,
        prompt: `## Full Recording Events
${fullRecording}

## Existing Step Summary
${JSON.stringify(summarySteps, null, 2)}`,
        temperature: 0,
        maxOutputTokens: 2048,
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
  const intentProfile = buildIntentProfile(planningSignals);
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

  // LLM planning (with one strict retry if the first plan is over-compressed)
  let plannedSteps: PlannedStep[] = [];
  let llmError: string | null = null;
  let planCompressionReason: string | null = null;

  if (apiKey && allTools.length > 0) {
    try {
      const gateway = createGateway({ apiKey });
      const plannerModel = resolveWorkflowPlannerModel();
      const runPlanner = async (strictMode: boolean) => {
        const { object } = await generateObject({
          model: gateway(plannerModel),
          schema: workflowPlanSchema,
          system: `You are a workflow planner. Given a full browser recording (sequence of user actions) and a catalog of API tools, produce a workflow that reproduces what the user did via API calls.

Rules:
- Output as many steps as needed to faithfully map user actions to API tool calls, up to 20 steps.
- Each step should pick the BEST matching tool from the catalog (by index). Use -1 only if no tool fits.
- For each step, infer as many input parameter values as possible from the recording data (URLs visited, text typed, buttons clicked, page titles, etc.).
- Collapse rapid sequences (e.g. multiple keystrokes) into a single step.
- If multiple contiguous steps should run for each item in a list, assign a shared non-empty "loopGroup" id on those steps.
- Use page titles and domains for context, not raw selectors.
- For the "inputs" field, use the tool's input parameter names as keys and fill in values from the recording.
- Only include input values you can confidently infer from the recording. Do not guess.

Common action-to-tool mapping hints (do not hardcode specific actions):
- Treat browser mechanics like "new tab", "address bar typing", "back", "highlight/select", and raw click navigation as intent context, not standalone API steps, unless a real API action exists.
- For search intent, prioritize tools whose names/descriptions indicate query/search capability.
- For web content retrieval intent, prioritize tools whose names/descriptions indicate fetch/scrape/extract/read-page capability.
- If multiple tools can satisfy web search/content retrieval, prefer Tavily toolkit actions when available in the provided catalog.
- For document writing intent, prioritize tools whose names/descriptions indicate create/update/insert text in documents.
- For spreadsheet writing intent, prioritize tools whose names/descriptions indicate add row/update cell/create sheet/table behavior.
- Only choose tools that actually exist in the provided catalog. If no suitable tool exists, return toolIndex -1.
- Never emit standalone steps for tab switching, tab focus changes, browser back/forward, popup close buttons, or stop-recording actions.
${strictMode ? `- Do NOT compress away major phases. If recording includes discovery/search, extraction/read-content, and destination write, keep explicit steps for each phase.
- If repeated item collection is evident, use loopGroup on contiguous repeated steps.
- Very short plans are only acceptable for truly single-phase tasks.` : ""}

Output quality:
- Prefer intent-level steps over low-level UI replay.
- Minimize unresolved required inputs by selecting tools whose required parameters can be inferred from the recording.`,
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
        return object.steps.map((step) => ({
          title: step.title,
          description: step.description,
          toolIndex: step.toolIndex,
          inputs: step.inputs,
          loopGroup: normalizeLoopGroup(step.loopGroup),
        }));
      };

      plannedSteps = await runPlanner(false);
      const compressionCheck = isPlanTooCompressed({
        plannedSteps,
        tools: allTools,
        profile: intentProfile,
      });
      if (compressionCheck.compressed) {
        planCompressionReason = compressionCheck.reasonParts.join("; ");
        plannedSteps = await runPlanner(true);
      }

      const enforced = enforceIntentCoverage({
        plannedSteps,
        tools: allTools,
        profile: intentProfile,
        payload,
        planningSignals,
      });
      plannedSteps = enforced.steps;
      if (enforced.repairReasons.length > 0) {
        const reason = enforced.repairReasons.join("; ");
        planCompressionReason = planCompressionReason
          ? `${planCompressionReason}; ${reason}`
          : reason;
      }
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
    }));
  }

  const nodes: GeneratedWorkflowModel["nodes"] = [];
  const variables: GeneratedWorkflowModel["variables"] = [];
  const loopGroups: Array<string | null> = [];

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
        nodeType: "action",
        title: planned.title,
        description: planned.description,
        toolId: null,
        actionId: null,
        defaults: planned.inputs,
        requiredInputs: ["tool_selection"],
        unresolvedInputs: ["tool_selection"],
      });
      variables.push({
        key: `node-${index + 1}.tool_selection`,
        valueType: "string",
        required: true,
        source: "tool_schema",
        scope: `node:node-${index + 1}`,
        defaultValue: null,
      });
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
        variables.push({
          key: `node-${index + 1}.${key}`,
          valueType: inferValueType(
            isRecord(properties[key]) ? properties[key] : {}
          ),
          required: required.includes(key),
          source: "recording",
          scope: `node:node-${index + 1}`,
          defaultValue: value,
        });
      }
    }

    // Check for remaining required inputs the LLM didn't fill
    for (const key of required) {
      if (key in defaults) continue;
      unresolvedInputs.push(key);
      variables.push({
        key: `node-${index + 1}.${key}`,
        valueType: inferValueType(
          isRecord(properties[key]) ? properties[key] : {}
        ),
        required: true,
        source: "tool_schema",
        scope: `node:node-${index + 1}`,
        defaultValue: null,
      });
    }

    nodes.push({
      id: `node-${index + 1}`,
      type: "tool",
      nodeType: "action",
      title: planned.title,
      description: planned.description,
      toolId: selectedTool.toolkitSlug,
      actionId: selectedTool.slug,
      defaults,
      requiredInputs: required,
      unresolvedInputs,
    });
    loopGroups.push(planned.loopGroup ?? null);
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
  if (planCompressionReason) {
    reasonParts.push(`Planner retry: ${planCompressionReason}`);
  }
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

import {
  collectProcessUrls,
  detectToolsFromProcess,
  buildWorkflowSteps,
} from "@/lib/process-presenter";
import type { ProcessPayload } from "@/lib/process-store";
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

const TOOL_TO_COMPOSIO_APP: Record<string, string> = {
  gmail: "gmail",
  "google-sheets": "googlesheets",
  slack: "slack",
  notion: "notion",
  salesforce: "salesforce",
  xero: "xero",
  github: "github",
};

const TOOLKIT_KEYWORD_HINTS: Record<string, string[]> = {
  gmail: ["gmail", "email", "inbox", "mail"],
  googlesheets: ["sheet", "sheets", "spreadsheet", "google sheets"],
  slack: ["slack", "channel", "dm", "message"],
  notion: ["notion", "page", "database", "workspace", "task"],
  salesforce: ["salesforce", "crm", "lead", "opportunity"],
  xero: ["xero", "invoice", "accounting", "bill"],
  github: ["github", "repo", "issue", "pull request", "pr"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asText(value: unknown, max = 240): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function toTokenSet(input: string) {
  return new Set(
    input
      .toLowerCase()
      .split(/[^a-z0-9]+/g)
      .filter((token) => token.length >= 3)
  );
}

function extractToolItems(input: unknown): unknown[] {
  if (Array.isArray(input)) return input;
  if (!isRecord(input)) return [];

  if (Array.isArray(input.items)) return input.items;
  if (Array.isArray(input.tools)) return input.tools;

  const entries = Object.entries(input).filter(([, value]) => isRecord(value));
  if (entries.length === 0) return [];
  return entries.map(([key, value]) => ({ __key: key, ...value }));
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
  if (!schema) return { required: [] as string[], properties: {} as Record<string, unknown> };

  const required = Array.isArray(schema.required)
    ? schema.required.filter((value): value is string => typeof value === "string")
    : [];
  const properties = isRecord(schema.properties) ? schema.properties : {};

  return { required, properties };
}

function inferValueType(property: unknown): "string" | "number" | "boolean" | "object" | "array" {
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

function scoreTool(stepText: string, tool: PlannerTool) {
  const stepTokens = toTokenSet(stepText);
  const toolTokens = toTokenSet(
    `${tool.slug} ${tool.name} ${tool.description} ${tool.toolkitSlug || ""}`
  );

  let score = 0;
  for (const token of stepTokens) {
    if (toolTokens.has(token)) score += 1;
  }

  const lowerStep = stepText.toLowerCase();
  const lowerTool = `${tool.slug} ${tool.name} ${tool.description}`.toLowerCase();

  if (lowerStep.includes("search") && /(search|find|query|lookup)/.test(lowerTool)) score += 3;
  if (lowerStep.includes("submit") && /(create|send|post|update|append)/.test(lowerTool)) score += 2;
  if (lowerStep.includes("type") && /(create|update|write|append)/.test(lowerTool)) score += 1;

  return score;
}

function inferPreferredToolkits(stepText: string, toolkitSlugs: string[]) {
  const lowerStep = stepText.toLowerCase();
  const preferred = new Set<string>();

  for (const slug of toolkitSlugs) {
    const keywords = TOOLKIT_KEYWORD_HINTS[slug] ?? [slug];
    if (keywords.some((keyword) => lowerStep.includes(keyword.toLowerCase()))) {
      preferred.add(slug);
    }
  }

  return preferred;
}

function pickBestTool(stepText: string, tools: PlannerTool[], toolkitSlugs: string[]): PlannerTool | null {
  const preferredToolkits = inferPreferredToolkits(stepText, toolkitSlugs);
  let best: PlannerTool | null = null;
  let bestScore = 0;

  for (const tool of tools) {
    let score = scoreTool(stepText, tool);
    if (preferredToolkits.size > 0) {
      if (tool.toolkitSlug && preferredToolkits.has(tool.toolkitSlug)) {
        score += 6;
      } else {
        score -= 1;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = tool;
    }
  }

  return bestScore > 0 ? best : null;
}

async function fetchComposioTools(args: {
  processId: string;
  payload: ProcessPayload;
  toolkitSlugs: string[];
  searchQuery: string;
}): Promise<PlannerTool[]> {
  const { composioClient } = await import("@/lib/composio");
  const rawToolsApi = (composioClient as unknown as Record<string, unknown>).tools;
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
  if (typeof getRawComposioTools === "function") {
    if (args.toolkitSlugs.length > 0) {
      appendTools(
        await (getRawComposioTools as (query: object) => Promise<unknown>)({
          toolkits: args.toolkitSlugs,
          limit: 30,
        })
      );
    }

    appendTools(
      await (getRawComposioTools as (query: object) => Promise<unknown>)({
        search: args.searchQuery,
        limit: 30,
      })
    );

    return results;
  }

  const get = rawToolsApi.get;
  if (typeof get === "function") {
    if (args.toolkitSlugs.length > 0) {
      appendTools(
        await (get as (userId: string, filters: object) => Promise<unknown>)(args.processId, {
          toolkits: args.toolkitSlugs,
          limit: 30,
        })
      );
    }

    appendTools(
      await (get as (userId: string, filters: object) => Promise<unknown>)(args.processId, {
        search: args.searchQuery,
        limit: 30,
      })
    );
  }

  return results;
}

export async function planGeneratedWorkflow({
  processId,
  payload,
  fetchTools = fetchComposioTools,
  now = new Date(),
}: PlanGeneratedWorkflowOptions): Promise<GeneratedWorkflowModel> {
  const summarySteps = buildWorkflowSteps(payload, 10);
  const semanticActionCount = payload.trace?.semanticActions.length ?? 0;
  const deterministicPlanStepCount = payload.trace?.deterministicPlan?.steps.length ?? 0;
  const detectedTools = detectToolsFromProcess(payload);
  const toolkitSlugs = Array.from(
    new Set(
      detectedTools
        .map((tool) => TOOL_TO_COMPOSIO_APP[tool.id] ?? null)
        .filter((slug): slug is string => Boolean(slug))
    )
  );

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
        reason: "No action summary steps available to build a generated workflow.",
        deterministicPlanStepCount,
        semanticActionCount,
        toolCandidates: detectedTools.map((tool) => tool.id),
      },
    };
  }

  const searchQuery = summarySteps.map((step) => step.description).join(" ").slice(0, 800);
  const fallbackUrl = collectProcessUrls(payload)[0] ?? null;

  let tools: PlannerTool[] = [];
  let toolSearchError: string | null = null;
  try {
    tools = await fetchTools({ processId, payload, toolkitSlugs, searchQuery });
  } catch (error) {
    toolSearchError = error instanceof Error ? error.message : "Tool search failed.";
  }

  const toolkitMatchedTools =
    toolkitSlugs.length === 0
      ? tools
      : tools.filter((tool) => tool.toolkitSlug && toolkitSlugs.includes(tool.toolkitSlug));
  const candidateTools = toolkitMatchedTools.length > 0 ? toolkitMatchedTools : tools;

  const nodes: GeneratedWorkflowModel["nodes"] = [];
  const variables: GeneratedWorkflowModel["variables"] = [];

  for (let index = 0; index < summarySteps.length; index += 1) {
    const step = summarySteps[index];
    const stepText = `${step.kind} ${step.description}`;
    const preferredToolkits = inferPreferredToolkits(stepText, toolkitSlugs);
    const stepTools =
      preferredToolkits.size > 0
        ? candidateTools.filter(
            (tool) => tool.toolkitSlug && preferredToolkits.has(tool.toolkitSlug)
          )
        : candidateTools;
    const selectedTool = pickBestTool(
      stepText,
      stepTools,
      toolkitSlugs
    );
    if (!selectedTool) {
      nodes.push({
        id: `node-${index + 1}`,
        type: "tool",
        title: step.kind,
        description: step.description,
        toolId: null,
        actionId: null,
        defaults: {},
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

    const { required, properties } = readSchemaProperties(selectedTool.inputSchema);
    const defaults: Record<string, unknown> = {};
    const unresolvedInputs: string[] = [];

    for (const [key, property] of Object.entries(properties)) {
      const inferred = inferDefaultValue({
        key,
        property,
        stepDescription: step.description,
        fallbackUrl,
      });

      if (inferred) {
        defaults[key] = inferred.value;
        variables.push({
          key: `node${index + 1}.${key}`,
          valueType: inferValueType(property),
          required: required.includes(key),
          source: inferred.source,
          defaultValue: inferred.value,
        });
      } else if (required.includes(key)) {
        unresolvedInputs.push(key);
        variables.push({
          key: `node${index + 1}.${key}`,
          valueType: inferValueType(property),
          required: true,
          source: "tool_schema",
          defaultValue: null,
        });
      }
    }

    nodes.push({
      id: `node-${index + 1}`,
      type: "tool",
      title: step.kind,
      description: step.description,
      toolId: selectedTool.toolkitSlug,
      actionId: selectedTool.slug,
      defaults,
      requiredInputs: required,
      unresolvedInputs,
    });
  }

  const edges: GeneratedWorkflowModel["edges"] = nodes.slice(1).map((node, index) => ({
    id: `edge-${nodes[index].id}-${node.id}`,
    source: nodes[index].id,
    target: node.id,
  }));

  const unresolvedVariables = Array.from(
    new Set(
      nodes.flatMap((node) => node.unresolvedInputs.map((input) => `${node.id}.${input}`))
    )
  );
  const mappedNodeCount = nodes.filter((node) => Boolean(node.actionId)).length;

  const status: GeneratedWorkflowModel["status"] =
    mappedNodeCount === 0 ? "not_configured" : unresolvedVariables.length > 0 ? "draft" : "ready";

  const reason =
    mappedNodeCount === 0
      ? toolSearchError
        ? `No workflow nodes generated because Composio tool search failed: ${toolSearchError}`
        : "No matching Composio tools found for the current recording summary."
      : unresolvedVariables.length > 0
        ? "Generated workflow draft created with unresolved required inputs."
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

import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { getProcessStoreBaseDir } from "@/lib/process-store-dir";
import type { GeneratedWorkflowModel } from "@/lib/workflow-model";

const STORE_DIR = path.join(getProcessStoreBaseDir(), "generated-workflows");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeText(value: unknown, fallback = "") {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed || fallback;
}

function getDraftFilePath(processId: string) {
  return path.join(STORE_DIR, `${path.basename(processId)}.json`);
}

async function ensureStoreDir() {
  await mkdir(STORE_DIR, { recursive: true });
}

function normalizeGeneratedWorkflow(input: unknown): GeneratedWorkflowModel | null {
  if (!isRecord(input)) return null;
  const status = normalizeText(input.status, "not_configured");
  const safeStatus: GeneratedWorkflowModel["status"] =
    status === "ready" || status === "draft" || status === "not_configured"
      ? status
      : "not_configured";

  const version = normalizeText(input.version, "1.0");
  const engine = normalizeText(input.engine, "composio-vercel-ai-sdk");

  const nodes = Array.isArray(input.nodes)
    ? input.nodes.map((entry, index) => {
        const record = isRecord(entry) ? entry : {};
        const nodeId = normalizeText(record.id, `node-${index + 1}`);
        const nodeTypeRaw = normalizeText(record.nodeType, "");
        const nodeType =
          nodeTypeRaw === "action" ||
          nodeTypeRaw === "condition" ||
          nodeTypeRaw === "loop_for_each" ||
          nodeTypeRaw === "loop_while" ||
          nodeTypeRaw === "transform" ||
          nodeTypeRaw === "trigger" ||
          nodeTypeRaw === "end"
            ? nodeTypeRaw
            : normalizeText(record.actionId, "") ? "action" : "transform";

        const controlRecord = isRecord(record.control) ? record.control : {};
        return {
          id: nodeId,
          type: normalizeText(record.type, "tool") === "control" ? "control" : "tool",
          nodeType,
          title: normalizeText(record.title, nodeId),
          description: normalizeText(record.description, ""),
          toolId: normalizeText(record.toolId, "") || null,
          actionId: normalizeText(record.actionId, "") || null,
          defaults: isRecord(record.defaults) ? record.defaults : {},
          requiredInputs: Array.isArray(record.requiredInputs)
            ? record.requiredInputs.filter((value): value is string => typeof value === "string")
            : [],
          unresolvedInputs: Array.isArray(record.unresolvedInputs)
            ? record.unresolvedInputs.filter((value): value is string => typeof value === "string")
            : [],
          control:
            nodeType === "loop_for_each" || nodeType === "loop_while" || nodeType === "condition"
              ? {
                  sourceExpression: normalizeText(controlRecord.sourceExpression, "") || null,
                  itemAlias: normalizeText(controlRecord.itemAlias, "") || null,
                  conditionExpression: normalizeText(controlRecord.conditionExpression, "") || null,
                  maxIterations:
                    typeof controlRecord.maxIterations === "number" &&
                    Number.isFinite(controlRecord.maxIterations)
                      ? Math.max(0, Math.trunc(controlRecord.maxIterations))
                      : null,
                }
              : undefined,
        };
      })
    : [];
  const edges = Array.isArray(input.edges)
    ? input.edges.map((entry, index) => {
        const record = isRecord(entry) ? entry : {};
        const edgeId = normalizeText(record.id, `edge-${index + 1}`);
        const kindRaw = normalizeText(record.kind, "sequence");
        const kind =
          kindRaw === "sequence" ||
          kindRaw === "true" ||
          kindRaw === "false" ||
          kindRaw === "loop_body" ||
          kindRaw === "loop_next" ||
          kindRaw === "loop_done" ||
          kindRaw === "error"
            ? kindRaw
            : "sequence";
        return {
          id: edgeId,
          source: normalizeText(record.source, ""),
          target: normalizeText(record.target, ""),
          label: normalizeText(record.label, "") || undefined,
          kind,
        };
      })
    : [];
  const variables = Array.isArray(input.variables)
    ? input.variables.map((entry) => {
        const record = isRecord(entry) ? entry : {};
        const valueTypeRaw = normalizeText(record.valueType, "string");
        const valueType =
          valueTypeRaw === "string" ||
          valueTypeRaw === "number" ||
          valueTypeRaw === "boolean" ||
          valueTypeRaw === "object" ||
          valueTypeRaw === "array"
            ? valueTypeRaw
            : "string";
        const sourceRaw = normalizeText(record.source, "default");
        const source =
          sourceRaw === "recording" ||
          sourceRaw === "tool_schema" ||
          sourceRaw === "default" ||
          sourceRaw === "expression"
            ? sourceRaw
            : "default";
        return {
          key: normalizeText(record.key, ""),
          valueType,
          required: Boolean(record.required),
          source,
          scope: normalizeText(record.scope, "") || undefined,
          defaultValue: "defaultValue" in record ? record.defaultValue : null,
          expression: normalizeText(record.expression, "") || undefined,
        };
      })
    : [];
  const unresolvedVariables = Array.isArray(input.unresolvedVariables)
    ? input.unresolvedVariables.filter((value): value is string => typeof value === "string")
    : [];

  const metadataRecord = isRecord(input.metadata) ? input.metadata : {};
  const metadata = {
    reason: normalizeText(metadataRecord.reason, ""),
    deterministicPlanStepCount:
      typeof metadataRecord.deterministicPlanStepCount === "number"
        ? Math.max(0, Math.trunc(metadataRecord.deterministicPlanStepCount))
        : 0,
    semanticActionCount:
      typeof metadataRecord.semanticActionCount === "number"
        ? Math.max(0, Math.trunc(metadataRecord.semanticActionCount))
        : 0,
    toolCandidates: Array.isArray(metadataRecord.toolCandidates)
      ? metadataRecord.toolCandidates
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim())
          .filter(Boolean)
      : [],
  };

  return {
    version: version === "1.0" ? "1.0" : "1.0",
    engine: engine === "composio-vercel-ai-sdk" ? "composio-vercel-ai-sdk" : "composio-vercel-ai-sdk",
    status: safeStatus,
    generatedAt: typeof input.generatedAt === "string" ? input.generatedAt : null,
    nodes: nodes as GeneratedWorkflowModel["nodes"],
    edges: edges as GeneratedWorkflowModel["edges"],
    variables: variables as GeneratedWorkflowModel["variables"],
    unresolvedVariables,
    metadata,
  };
}

export async function saveGeneratedWorkflowDraft(
  processId: string,
  model: GeneratedWorkflowModel
): Promise<void> {
  await ensureStoreDir();
  const filePath = getDraftFilePath(processId);
  await writeFile(filePath, JSON.stringify(model), "utf8");
}

export async function getGeneratedWorkflowDraft(
  processId: string
): Promise<GeneratedWorkflowModel | null> {
  const filePath = getDraftFilePath(processId);
  try {
    const raw = await readFile(filePath, "utf8");
    return normalizeGeneratedWorkflow(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function deleteGeneratedWorkflowDraft(processId: string): Promise<void> {
  const filePath = getDraftFilePath(processId);
  try {
    await unlink(filePath);
  } catch {
    // best effort cleanup
  }
}

import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import type { GeneratedWorkflowModel } from "@/lib/workflow-model";

const STORE_DIR = path.join(process.cwd(), ".process-store", "generated-workflows");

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

  const nodes = Array.isArray(input.nodes) ? input.nodes : [];
  const edges = Array.isArray(input.edges) ? input.edges : [];
  const variables = Array.isArray(input.variables) ? input.variables : [];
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

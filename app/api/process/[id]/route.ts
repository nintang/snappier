import { deleteGeneratedWorkflowDraft } from "@/lib/generated-workflow-store";
import { deleteProcessResult, getProcessResult, patchProcessAiSteps } from "@/lib/process-store";
import { summarizeWorkflow } from "@/lib/workflow-summarizer";
import { NextResponse } from "next/server";

type Params = {
  params: Promise<{ id: string }>;
};

const aiSummaryInFlight = new Set<string>();
const aiSummaryLastAttemptAt = new Map<string, number>();
const AI_SUMMARY_BACKFILL_COOLDOWN_MS = 30_000;

function shouldBackfillAiSummary(processId: string, hasAiSteps: boolean) {
  if (hasAiSteps) return false;
  if (!process.env.AI_GATEWAY_API_KEY) return false;
  if (aiSummaryInFlight.has(processId)) return false;

  const now = Date.now();
  const lastAttemptAt = aiSummaryLastAttemptAt.get(processId);
  if (typeof lastAttemptAt === "number" && now - lastAttemptAt < AI_SUMMARY_BACKFILL_COOLDOWN_MS) {
    return false;
  }

  aiSummaryLastAttemptAt.set(processId, now);
  return true;
}

function backfillAiSummary(processId: string, payload: Awaited<ReturnType<typeof getProcessResult>>) {
  if (!payload) return;
  if (!shouldBackfillAiSummary(processId, Boolean(payload.aiSteps?.length))) return;

  aiSummaryInFlight.add(processId);
  summarizeWorkflow(payload)
    .then((aiSteps) => {
      if (aiSteps.length > 0) {
        return patchProcessAiSteps(processId, aiSteps);
      }
    })
    .catch(() => {
      // best effort backfill only
    })
    .finally(() => {
      aiSummaryInFlight.delete(processId);
    });
}

export async function GET(_: Request, context: Params) {
  const { id } = await context.params;
  const payload = await getProcessResult(id);

  if (!payload) {
    return NextResponse.json(
      { error: "Process not found" },
      { status: 404 }
    );
  }

  // Lazy backfill (guarded): avoid duplicate summarize runs during polling/refresh.
  backfillAiSummary(id, payload);

  return NextResponse.json(payload);
}

export async function DELETE(_: Request, context: Params) {
  const { id } = await context.params;
  const deleted = await deleteProcessResult(id);

  if (!deleted) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  await deleteGeneratedWorkflowDraft(id);
  aiSummaryInFlight.delete(id);
  aiSummaryLastAttemptAt.delete(id);

  return NextResponse.json({ ok: true });
}

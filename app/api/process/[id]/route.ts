import { deleteGeneratedWorkflowDraft } from "@/lib/generated-workflow-store";
import { deleteProcessResult, getProcessResult, patchProcessAiSteps } from "@/lib/process-store";
import { summarizeWorkflow } from "@/lib/workflow-summarizer";
import { NextResponse } from "next/server";

type Params = {
  params: Promise<{ id: string }>;
};

export async function GET(_: Request, context: Params) {
  const { id } = await context.params;
  const payload = await getProcessResult(id);

  if (!payload) {
    return NextResponse.json(
      { error: "Process not found" },
      { status: 404 }
    );
  }

  // Lazy backfill: if no AI steps yet, trigger summarization in background
  if (!payload.aiSteps || payload.aiSteps.length === 0) {
    summarizeWorkflow(payload)
      .then((aiSteps) => {
        if (aiSteps.length > 0) {
          return patchProcessAiSteps(id, aiSteps);
        }
      })
      .catch(() => {});
  }

  return NextResponse.json(payload);
}

export async function DELETE(_: Request, context: Params) {
  const { id } = await context.params;
  const deleted = await deleteProcessResult(id);

  if (!deleted) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  await deleteGeneratedWorkflowDraft(id);

  return NextResponse.json({ ok: true });
}

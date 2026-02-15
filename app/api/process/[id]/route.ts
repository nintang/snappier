import { deleteGeneratedWorkflowDraft } from "@/lib/generated-workflow-store";
import { ensureProcessAnalysisRunning } from "@/lib/process-analysis";
import { deleteProcessResult } from "@/lib/process-store";
import { NextResponse } from "next/server";

type Params = {
  params: Promise<{ id: string }>;
};

export async function GET(_: Request, context: Params) {
  const { id } = await context.params;
  const payload = await ensureProcessAnalysisRunning(id);

  if (!payload) {
    return NextResponse.json(
      { error: "Process not found" },
      { status: 404 }
    );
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

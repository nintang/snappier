import { deleteGeneratedWorkflowDraft } from "@/lib/generated-workflow-store";
import { ensureProcessAnalysisRunning } from "@/lib/process-analysis";
import { deleteProcessResult } from "@/lib/process-store";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

type Params = {
  params: Promise<{ id: string }>;
};

export async function GET(_: Request, context: Params) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const payload = await ensureProcessAnalysisRunning(id, userId);

  if (!payload) {
    return NextResponse.json(
      { error: "Process not found" },
      { status: 404 }
    );
  }

  return NextResponse.json(payload);
}

export async function DELETE(_: Request, context: Params) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const deleted = await deleteProcessResult(id, userId);

  if (!deleted) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  await deleteGeneratedWorkflowDraft(id);

  return NextResponse.json({ ok: true });
}

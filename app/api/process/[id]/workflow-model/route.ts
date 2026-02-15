import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

import { getGeneratedWorkflowDraft, saveGeneratedWorkflowDraft } from "@/lib/generated-workflow-store";
import { getProcessResult } from "@/lib/process-store";
import { planGeneratedWorkflow } from "@/lib/workflow-planner";
import { buildWorkflowViewModel, buildWorkflowViewModelWithGenerated } from "@/lib/workflow-model";

type Params = {
  params: Promise<{ id: string }>;
};

export async function GET(_: Request, context: Params) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const payload = await getProcessResult(id, userId);

  if (!payload) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  const generatedWorkflow = await getGeneratedWorkflowDraft(id);
  if (generatedWorkflow) {
    return NextResponse.json(buildWorkflowViewModelWithGenerated(id, payload, generatedWorkflow));
  }

  return NextResponse.json(await buildWorkflowViewModel(id, payload));
}

export async function POST(_: Request, context: Params) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const payload = await getProcessResult(id, userId);

  if (!payload) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  try {
    const generatedWorkflow = await planGeneratedWorkflow({
      processId: id,
      payload,
      entityId: userId,
    });
    await saveGeneratedWorkflowDraft(id, generatedWorkflow);
    return NextResponse.json(
      buildWorkflowViewModelWithGenerated(id, payload, generatedWorkflow)
    );
  } catch (error: unknown) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to generate workflow." },
      { status: 500 }
    );
  }
}

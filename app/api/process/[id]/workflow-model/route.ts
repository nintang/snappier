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

type NodeUpdateBody = {
  nodeId: string;
  updates: {
    defaults?: Record<string, unknown>;
    control?: {
      sourceExpression?: string | null;
      itemAlias?: string | null;
      conditionExpression?: string | null;
      maxIterations?: number | null;
    };
  };
};

export async function PATCH(request: Request, context: Params) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const existing = await getGeneratedWorkflowDraft(id);
  if (!existing) {
    return NextResponse.json({ error: "No generated workflow found" }, { status: 404 });
  }

  const body = (await request.json()) as NodeUpdateBody;
  if (!body.nodeId || !body.updates) {
    return NextResponse.json({ error: "nodeId and updates are required" }, { status: 400 });
  }

  const nodeIndex = existing.nodes.findIndex((n) => n.id === body.nodeId);
  if (nodeIndex === -1) {
    return NextResponse.json({ error: "Node not found" }, { status: 404 });
  }

  const node = { ...existing.nodes[nodeIndex] };
  if (body.updates.defaults) {
    node.defaults = { ...node.defaults, ...body.updates.defaults };
    node.unresolvedInputs = node.requiredInputs.filter(
      (key) =>
        node.defaults[key] === undefined ||
        node.defaults[key] === null ||
        node.defaults[key] === ""
    );
  }
  if (body.updates.control && node.control) {
    node.control = { ...node.control, ...body.updates.control };
  }

  const updatedNodes = [...existing.nodes];
  updatedNodes[nodeIndex] = node;

  const updatedWorkflow = {
    ...existing,
    nodes: updatedNodes,
    unresolvedVariables: Array.from(
      new Set(
        updatedNodes.flatMap((n) =>
          n.unresolvedInputs.map((i) => `${n.id}.${i}`)
        )
      )
    ),
  };

  await saveGeneratedWorkflowDraft(id, updatedWorkflow);
  return NextResponse.json({ ok: true, workflow: updatedWorkflow });
}

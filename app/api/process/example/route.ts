import { randomUUID } from "crypto";
import { NextResponse } from "next/server";

import { buildSimulatedGeneratedWorkflow, buildSimulatedRecordingPayload } from "@/lib/example-recording";
import { saveGeneratedWorkflowDraft } from "@/lib/generated-workflow-store";
import { saveProcessResult } from "@/lib/process-store";
import { planGeneratedWorkflow } from "@/lib/workflow-planner";

type ExampleProcessRequest = {
  generateWorkflow?: boolean;
};

export async function POST(request: Request) {
  const processId = randomUUID();

  let body: ExampleProcessRequest = {};
  try {
    body = (await request.json()) as ExampleProcessRequest;
  } catch {
    body = {};
  }

  const payload = buildSimulatedRecordingPayload();
  await saveProcessResult(processId, payload);

  if (!body.generateWorkflow) {
    return NextResponse.json({ processId, generated: false });
  }

  try {
    let generatedWorkflow = await planGeneratedWorkflow({
      processId,
      payload,
    });
    const mappedToolCount = generatedWorkflow.nodes.filter((node) => Boolean(node.toolId)).length;
    if (mappedToolCount === 0) {
      generatedWorkflow = buildSimulatedGeneratedWorkflow();
    }
    await saveGeneratedWorkflowDraft(processId, generatedWorkflow);

    return NextResponse.json({
      processId,
      generated: true,
      workflowStatus: generatedWorkflow.status,
      nodeCount: generatedWorkflow.nodes.length,
      unresolvedCount: generatedWorkflow.unresolvedVariables.length,
    });
  } catch {
    const generatedWorkflow = buildSimulatedGeneratedWorkflow();
    await saveGeneratedWorkflowDraft(processId, generatedWorkflow);

    return NextResponse.json({
      processId,
      generated: true,
      workflowStatus: generatedWorkflow.status,
      nodeCount: generatedWorkflow.nodes.length,
      unresolvedCount: generatedWorkflow.unresolvedVariables.length,
    });
  }
}

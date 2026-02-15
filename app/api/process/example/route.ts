import { randomUUID } from "crypto";
import { NextResponse } from "next/server";

import {
  buildSimulatedGeneratedWorkflow,
  buildSimulatedRecordingPayload,
  buildSearchToGoogleDocPayload,
  buildSearchToGoogleDocWorkflow,
} from "@/lib/example-recording";
import { saveGeneratedWorkflowDraft } from "@/lib/generated-workflow-store";
import { saveProcessResult } from "@/lib/process-store";
import { planGeneratedWorkflow } from "@/lib/workflow-planner";

type ExampleProcessRequest = {
  generateWorkflow?: boolean;
  /** "invoice-followup" (default) or "search-to-doc" */
  example?: string;
};

export async function POST(request: Request) {
  const processId = randomUUID();

  let body: ExampleProcessRequest = {};
  try {
    body = (await request.json()) as ExampleProcessRequest;
  } catch {
    body = {};
  }

  const exampleType = body.example ?? "invoice-followup";
  const payload =
    exampleType === "search-to-doc"
      ? buildSearchToGoogleDocPayload()
      : buildSimulatedRecordingPayload();
  const fallbackWorkflow =
    exampleType === "search-to-doc"
      ? buildSearchToGoogleDocWorkflow
      : buildSimulatedGeneratedWorkflow;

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
      generatedWorkflow = fallbackWorkflow();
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
    const generatedWorkflow = fallbackWorkflow();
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

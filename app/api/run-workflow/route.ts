import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

import { buildWorkflowSteps, inferSourceLabel, inferWorkflowName } from "@/lib/process-presenter";
import { getProcessResult } from "@/lib/process-store";
import { appendRunLog, createRun, markRunCompleted } from "@/lib/run-store";
import { getGeneratedWorkflowDraft } from "@/lib/generated-workflow-store";
import { executeWorkflow } from "@/lib/workflow-executor";

type RunWorkflowRequest = {
  processId?: string;
};

export async function POST(request: Request) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as RunWorkflowRequest;
    const processId = typeof body.processId === "string" ? body.processId : "";

    if (!processId) {
      return NextResponse.json({ error: "processId is required" }, { status: 400 });
    }

    const processData = await getProcessResult(processId, userId);
    if (!processData) {
      return NextResponse.json({ error: `Process "${processId}" not found` }, { status: 404 });
    }

    const summarySteps = buildWorkflowSteps(processData);
    if (summarySteps.length === 0) {
      return NextResponse.json({ error: "No actionable steps found for this process" }, { status: 400 });
    }

    const run = await createRun({
      processId,
      workflow: inferWorkflowName(processData, `Workflow ${processId.slice(0, 8)}`),
      source: inferSourceLabel(processData),
    });

    const generatedWorkflow = await getGeneratedWorkflowDraft(processId);
    if (!generatedWorkflow || generatedWorkflow.status === "not_configured") {
      await appendRunLog(run.id, "No generated workflow available. Generate one first.");
      await markRunCompleted(run.id, "failed", {
        errorSummary: "No generated workflow found. Generate a workflow first.",
      });
      return NextResponse.json({
        runId: run.id,
        processId,
        engine: run.engine,
        status: "failed",
        startedAt: run.createdAt,
        message: "No generated workflow found. Generate a workflow first.",
      });
    }

    await appendRunLog(
      run.id,
      `Workflow execution queued with ${summarySteps.length} summary steps and ${
        generatedWorkflow.nodes.filter((node) => node.nodeType === "action").length
      } action step(s).`
    );

    void executeWorkflow({
      runId: run.id,
      processId,
      workflow: generatedWorkflow,
      entityId: userId,
    }).catch((error) => {
      console.error(`[run-workflow] background execution error for run ${run.id}:`, error);
    });

    return NextResponse.json({
      runId: run.id,
      processId,
      engine: run.engine,
      status: run.status,
      startedAt: run.createdAt,
      message: "Workflow execution started.",
    });
  } catch (error: unknown) {
    console.error("[run-workflow] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}

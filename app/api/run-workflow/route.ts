import { NextResponse } from "next/server";

import { inferSourceLabel, inferWorkflowName } from "@/lib/process-presenter";
import { getProcessResult } from "@/lib/process-store";
import { appendRunLog, createRun } from "@/lib/run-store";

type RunWorkflowRequest = {
  processId?: string;
};

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as RunWorkflowRequest;
    const processId = typeof body.processId === "string" ? body.processId : "";

    if (!processId) {
      return NextResponse.json({ error: "processId is required" }, { status: 400 });
    }

    const processData = await getProcessResult(processId);
    if (!processData) {
      return NextResponse.json({ error: `Process "${processId}" not found` }, { status: 404 });
    }

    const semanticActions = processData.trace?.semanticActions ?? [];
    if (semanticActions.length === 0) {
      return NextResponse.json({ error: "No semantic actions found for this process" }, { status: 400 });
    }

    const run = await createRun({
      processId,
      workflow: inferWorkflowName(processData, `Workflow ${processId.slice(0, 8)}`),
      source: inferSourceLabel(processData),
    });

    await appendRunLog(
      run.id,
      `Composio workflow run created with ${semanticActions.length} semantic actions. ` +
        `Awaiting AI orchestration via Vercel AI SDK.`
    );

    return NextResponse.json({
      runId: run.id,
      processId,
      engine: run.engine,
      status: run.status,
      startedAt: run.createdAt,
      message: "Composio workflow run created. Use Vercel AI SDK to execute.",
    });
  } catch (error: unknown) {
    console.error("[run-workflow] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}

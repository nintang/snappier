import { NextResponse } from "next/server";

import { runDeterministicReplay } from "@/lib/playwright-runner";
import { inferSourceLabel, inferWorkflowName } from "@/lib/process-presenter";
import { getProcessResult } from "@/lib/process-store";
import { appendRunLog, createRun, type RunEngine } from "@/lib/run-store";
import { runSemanticReplay } from "@/lib/semantic-runner";

type RunWorkflowRequest = {
  processId?: string;
  engine?: "deterministic" | "semantic";
};

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as RunWorkflowRequest;
    const processId = typeof body.processId === "string" ? body.processId : "";
    const engine: RunEngine = body.engine === "semantic" ? "semantic" : "deterministic";

    if (!processId) {
      return NextResponse.json({ error: "processId is required" }, { status: 400 });
    }

    const processData = await getProcessResult(processId);
    if (!processData) {
      return NextResponse.json({ error: `Process "${processId}" not found` }, { status: 404 });
    }

    if (engine === "deterministic") {
      const plan = processData.trace?.deterministicPlan ?? null;
      if (!plan || plan.steps.length === 0 || plan.unavailableReason) {
        const reason = plan?.unavailableReason || "No deterministic plan is available for this recording.";
        return NextResponse.json(
          {
            error: `${reason} Please re-record this workflow with deterministic capture enabled.`,
            code: "DETERMINISTIC_PLAN_UNAVAILABLE",
          },
          { status: 409 }
        );
      }

      const run = await createRun({
        processId,
        workflow: inferWorkflowName(processData, `Workflow ${processId.slice(0, 8)}`),
        source: inferSourceLabel(processData),
        engine,
        steps: plan.steps,
      });

      void runDeterministicReplay({
        runId: run.id,
        processId,
        plan,
      }).catch(async (error) => {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[run-workflow] deterministic run failed (${run.id}):`, error);
        await appendRunLog(run.id, `Deterministic runner error: ${message}`);
      });

      return NextResponse.json({
        runId: run.id,
        processId,
        engine,
        status: run.status,
        sessionId: run.sessionId,
        sessionUrl: run.sessionUrl,
        startedAt: run.createdAt,
        message: "Deterministic replay queued.",
      });
    }

    const semanticActions = processData.trace?.semanticActions ?? [];
    if (semanticActions.length === 0) {
      return NextResponse.json({ error: "No semantic actions found for this process" }, { status: 400 });
    }

    const run = await createRun({
      processId,
      workflow: inferWorkflowName(processData, `Workflow ${processId.slice(0, 8)}`),
      source: inferSourceLabel(processData),
      engine,
    });

    void runSemanticReplay({
      runId: run.id,
      semanticActions,
    }).catch(async (error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[run-workflow] semantic run failed (${run.id}):`, error);
      await appendRunLog(run.id, `Semantic runner error: ${message}`);
    });

    return NextResponse.json({
      runId: run.id,
      processId,
      engine,
      status: run.status,
      sessionId: run.sessionId,
      sessionUrl: run.sessionUrl,
      startedAt: run.createdAt,
      message: "Semantic replay queued.",
    });
  } catch (error: unknown) {
    console.error("[run-workflow] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}

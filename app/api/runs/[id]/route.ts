import { NextResponse } from "next/server";

import { getRun } from "@/lib/run-store";

type Params = {
  params: Promise<{ id: string }>;
};

export async function GET(_: Request, context: Params) {
  const { id } = await context.params;
  const run = await getRun(id);

  if (!run) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 });
  }

  return NextResponse.json({
    id: run.id,
    processId: run.processId,
    workflow: run.workflow,
    source: run.source,
    engine: run.engine,
    status: run.status,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    durationMs: run.durationMs,
    sessionId: run.sessionId,
    sessionUrl: run.sessionUrl,
    errorSummary: run.errorSummary,
    steps: run.steps,
    logs: run.logs,
  });
}

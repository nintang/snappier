import { NextResponse } from "next/server";

import { listRuns } from "@/lib/run-store";

function normalizeLimit(raw: string | null) {
  const parsed = Number(raw ?? "");
  if (!Number.isFinite(parsed)) return 100;
  return Math.min(500, Math.max(1, Math.trunc(parsed)));
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const limit = normalizeLimit(searchParams.get("limit"));
  const runs = await listRuns(limit);

  return NextResponse.json({
    runs: runs.map((run) => ({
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
      stepPreview: run.steps.slice(0, 6).map((step) => step.label),
    })),
  });
}

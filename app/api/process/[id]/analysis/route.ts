import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

import { triggerProcessAnalysis } from "@/lib/process-analysis";

type Params = {
  params: Promise<{ id: string }>;
};

type StartAnalysisRequest = {
  force?: boolean;
  prompt?: string;
};

export async function POST(request: Request, context: Params) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;

  let body: StartAnalysisRequest = {};
  try {
    body = (await request.json()) as StartAnalysisRequest;
  } catch {
    body = {};
  }

  const result = await triggerProcessAnalysis(id, {
    force: Boolean(body.force),
    prompt: typeof body.prompt === "string" ? body.prompt : undefined,
  }, userId);

  if (!result.process) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  if (result.reason === "not_available") {
    return NextResponse.json(
      {
        error: "No video available for Gemini analysis.",
        analysis: result.process.analysis,
      },
      { status: 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    started: result.started,
    reason: result.reason,
    analysis: result.process.analysis,
  });
}

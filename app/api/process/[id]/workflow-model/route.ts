import { NextResponse } from "next/server";

import { getProcessResult } from "@/lib/process-store";
import { buildWorkflowViewModel } from "@/lib/workflow-model";

type Params = {
  params: Promise<{ id: string }>;
};

export async function GET(_: Request, context: Params) {
  const { id } = await context.params;
  const payload = await getProcessResult(id);

  if (!payload) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  return NextResponse.json(buildWorkflowViewModel(id, payload));
}

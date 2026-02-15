import { NextResponse } from "next/server";

import { getProcessResult } from "@/lib/process-store";
import { detectToolsForProcess } from "@/lib/tools";

type Params = {
  params: Promise<{ id: string }>;
};

/**
 * GET /api/process/:id/detected-tools
 *
 * Returns tools detected from a process recording's URLs and content.
 */
export async function GET(_: Request, context: Params) {
  const { id } = await context.params;
  const payload = await getProcessResult(id);

  if (!payload) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  const tools = await detectToolsForProcess(payload);
  return NextResponse.json({ tools });
}

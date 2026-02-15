import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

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
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const payload = await getProcessResult(id, userId);

  if (!payload) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  const tools = await detectToolsForProcess(payload);
  return NextResponse.json({ tools });
}

import { NextResponse } from "next/server";

import { getComposioAppSlug, isToolConnected } from "@/lib/composio";

/**
 * GET /api/connections/status?entityId=<userId>&toolId=<toolId>
 *
 * Checks whether a user has an active Composio connection for a given tool.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const entityId = searchParams.get("entityId") ?? "";
  const toolId = searchParams.get("toolId") ?? "";

  if (!entityId || !toolId) {
    return NextResponse.json(
      { error: "entityId and toolId are required" },
      { status: 400 }
    );
  }

  const composioSlug = getComposioAppSlug(toolId);
  if (!composioSlug) {
    return NextResponse.json({ toolId, connected: false });
  }

  const connected = await isToolConnected(entityId, composioSlug);
  return NextResponse.json({ toolId, connected });
}

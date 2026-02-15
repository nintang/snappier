import { NextResponse } from "next/server";

import { isToolConnected } from "@/lib/composio";

/**
 * GET /api/connections/status?entityId=<userId>&toolId=<toolkitSlug>
 *
 * Checks whether a user has an active Composio connection for a given toolkit.
 * `toolId` is now a Composio toolkit slug directly.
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

  const connected = await isToolConnected(entityId, toolId);
  return NextResponse.json({ toolId, connected });
}

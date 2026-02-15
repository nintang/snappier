import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

import { isToolConnected } from "@/lib/composio";

/**
 * GET /api/connections/status?toolId=<toolkitSlug>
 *
 * Checks whether the authenticated user has an active Composio connection for a toolkit.
 * `toolId` is now a Composio toolkit slug directly.
 */
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 }
    );
  }

  const { searchParams } = new URL(request.url);
  const toolId = searchParams.get("toolId") ?? "";

  if (!toolId) {
    return NextResponse.json(
      { error: "toolId is required" },
      { status: 400 }
    );
  }

  const connected = await isToolConnected(userId, toolId);
  return NextResponse.json({ toolId, connected });
}

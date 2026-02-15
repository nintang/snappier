import { NextResponse } from "next/server";

import { composioClient } from "@/lib/composio";

/**
 * GET /api/connections/all?entityId=<userId>
 *
 * Returns the connection status for every known tool for a given entity.
 * Uses a single Composio API call to list all active connected accounts,
 * then maps them back to internal tool IDs.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const entityId = searchParams.get("entityId") ?? "";

  if (!entityId) {
    return NextResponse.json(
      { error: "entityId is required" },
      { status: 400 }
    );
  }

  try {
    const accounts = await composioClient.connectedAccounts.list({
      userIds: [entityId],
    });

    const connected: string[] = [];
    for (const account of accounts.items) {
      if (account.status === "ACTIVE" && account.toolkit?.slug) {
        connected.push(account.toolkit.slug);
      }
    }

    return NextResponse.json({ entityId, connected });
  } catch (error) {
    console.error("[connections/all] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}

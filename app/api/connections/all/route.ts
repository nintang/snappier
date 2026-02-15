import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

import { composioClient } from "@/lib/composio";

/**
 * GET /api/connections/all
 *
 * Returns the connection status for every known tool for the authenticated user.
 * Uses a single Composio API call to list all active connected accounts,
 * then maps them back to internal tool IDs.
 */
export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 }
    );
  }

  try {
    const accounts = await composioClient.connectedAccounts.list({
      userIds: [userId],
    });

    const connected = new Set<string>();
    for (const account of accounts.items) {
      if (account.status === "ACTIVE" && account.toolkit?.slug) {
        connected.add(account.toolkit.slug);
      }
    }

    return NextResponse.json({ connected: Array.from(connected) });
  } catch (error) {
    console.error("[connections/all] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}

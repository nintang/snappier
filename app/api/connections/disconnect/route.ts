import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

import { composioClient } from "@/lib/composio";

type DisconnectRequest = {
  toolId?: string;
};

/**
 * POST /api/connections/disconnect
 *
 * Deletes all connected accounts for the authenticated user for a given toolkit.
 */
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 }
    );
  }

  let body: DisconnectRequest = {};
  try {
    body = (await request.json()) as DisconnectRequest;
  } catch {
    body = {};
  }

  const toolId = body.toolId?.trim() ?? "";
  if (!toolId) {
    return NextResponse.json(
      { error: "toolId is required" },
      { status: 400 }
    );
  }

  try {
    const accounts = await composioClient.connectedAccounts.list({
      userIds: [userId],
      toolkitSlugs: [toolId],
    });

    const matchingAccounts = accounts.items.filter(
      (account) => account.toolkit?.slug === toolId
    );

    const results = await Promise.allSettled(
      matchingAccounts.map((account) =>
        composioClient.connectedAccounts.delete(account.id)
      )
    );

    const deletedCount = results.filter((result) => result.status === "fulfilled").length;
    const failedCount = results.length - deletedCount;

    return NextResponse.json({
      toolId,
      deletedCount,
      failedCount,
    });
  } catch (error) {
    console.error("[connections/disconnect] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}

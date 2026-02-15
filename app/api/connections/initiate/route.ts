import { NextResponse } from "next/server";

import { composioClient, getComposioAppSlug } from "@/lib/composio";

type InitiateRequest = {
  toolId?: string;
  entityId?: string;
  redirectUrl?: string;
};

/**
 * POST /api/connections/initiate
 *
 * Starts a Composio OAuth flow for the given tool.
 * Returns a `redirectUrl` that the client should navigate to.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as InitiateRequest;
    const toolId = body.toolId ?? "";
    const entityId = body.entityId ?? "";
    const redirectUrl = body.redirectUrl ?? "";

    if (!toolId || !entityId) {
      return NextResponse.json(
        { error: "toolId and entityId are required" },
        { status: 400 }
      );
    }

    const composioSlug = getComposioAppSlug(toolId);
    if (!composioSlug) {
      return NextResponse.json(
        { error: `No Composio integration for tool "${toolId}"` },
        { status: 400 }
      );
    }

    // Look up the default auth config for this toolkit
    const authConfigs = await composioClient.authConfigs.list({
      toolkit: composioSlug,
    });
    const authConfig = authConfigs.items[0];
    if (!authConfig) {
      return NextResponse.json(
        { error: `No auth config found for toolkit "${composioSlug}". Set one up in the Composio dashboard.` },
        { status: 404 }
      );
    }

    const connectionRequest = await composioClient.connectedAccounts.link(
      entityId,
      authConfig.id,
      { callbackUrl: redirectUrl || undefined }
    );

    return NextResponse.json({
      redirectUrl: connectionRequest.redirectUrl,
      connectionId: connectionRequest.id,
    });
  } catch (error: unknown) {
    console.error("[connections/initiate] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}

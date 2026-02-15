import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

import {
  buildConnectionsCallbackUrl,
  inferReturnToFromLegacyRedirectUrl,
  normalizeReturnToPath,
} from "@/lib/connection-return";
import { composioClient } from "@/lib/composio";

type InitiateRequest = {
  toolId?: string;
  returnTo?: string;
  entityId?: string;
  redirectUrl?: string;
};

/**
 * POST /api/connections/initiate
 *
 * Starts a Composio OAuth flow for the given toolkit.
 * `toolId` is now a Composio toolkit slug directly.
 * `returnTo` is an optional internal app path used after callback.
 * Returns a `redirectUrl` that the client should navigate to.
 */
export async function POST(request: Request) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as InitiateRequest;
    const toolkitSlug = body.toolId ?? "";
    const returnToPath =
      normalizeReturnToPath(body.returnTo) ??
      inferReturnToFromLegacyRedirectUrl(body.redirectUrl, request.url);

    if (!toolkitSlug) {
      return NextResponse.json(
        { error: "toolId is required" },
        { status: 400 }
      );
    }

    // Look up the default auth config for this toolkit, or auto-create one
    // using Composio's managed OAuth credentials so users never need to
    // manually configure integrations in the Composio dashboard.
    const authConfigs = await composioClient.authConfigs.list({
      toolkit: toolkitSlug,
    });
    let authConfigId = authConfigs.items[0]?.id;

    if (!authConfigId) {
      try {
        const created = await composioClient.authConfigs.create(toolkitSlug, {
          type: "use_composio_managed_auth" as const,
        });
        authConfigId = created.id;
      } catch (createErr) {
        console.error(
          `[connections/initiate] Failed to auto-create auth config for "${toolkitSlug}":`,
          createErr
        );
        return NextResponse.json(
          {
            error: `Could not set up authentication for "${toolkitSlug}". This toolkit may not support Composio-managed auth — configure it manually in the Composio dashboard.`,
          },
          { status: 404 }
        );
      }
    }

    const connectionRequest = await composioClient.connectedAccounts.link(
      userId,
      authConfigId,
      { callbackUrl: buildConnectionsCallbackUrl(request.url, returnToPath) }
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

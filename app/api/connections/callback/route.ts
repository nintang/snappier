import { NextResponse } from "next/server";

import { normalizeReturnToPath } from "@/lib/connection-return";

/**
 * GET /api/connections/callback
 *
 * Composio redirects here after the user completes OAuth.
 * We redirect the user back to the originating app route.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const safeReturnTo = normalizeReturnToPath(searchParams.get("returnTo"));
  if (safeReturnTo) {
    return NextResponse.redirect(new URL(safeReturnTo, request.url));
  }

  // Legacy fallback for older connect flows.
  const entityId = searchParams.get("entityId") ?? searchParams.get("state") ?? "";

  if (entityId) {
    return NextResponse.redirect(
      new URL(`/connect/${encodeURIComponent(entityId)}`, request.url)
    );
  }

  return NextResponse.redirect(new URL("/connections", request.url));
}

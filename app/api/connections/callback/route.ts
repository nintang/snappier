import { NextResponse } from "next/server";

/**
 * GET /api/connections/callback
 *
 * Composio redirects here after the user completes OAuth.
 * We redirect the user back to the /connect page for their workflow.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);

  // The entityId (workflowId) should be passed via the `state` or a custom param
  // when initiating the connection. Composio may include it as a query parameter.
  const entityId = searchParams.get("entityId") ?? searchParams.get("state") ?? "";

  if (entityId) {
    return NextResponse.redirect(
      new URL(`/connect/${encodeURIComponent(entityId)}`, request.url)
    );
  }

  // Fallback: redirect to the start page if we can't determine the workflow
  return NextResponse.redirect(new URL("/start", request.url));
}

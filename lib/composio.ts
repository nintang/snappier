import { Composio } from "@composio/core";
import { VercelProvider } from "@composio/vercel";

/**
 * Singleton Composio client configured with the Vercel AI SDK provider.
 * Teammate can use `composioClient.tools.get(userId, { toolkits: [...] })`
 * to retrieve tools in Vercel AI SDK format for use with `generateText`/`streamText`.
 */
export const composioClient = new Composio({
  apiKey: process.env.COMPOSIO_API_KEY,
  provider: new VercelProvider(),
});

/**
 * Check whether a user has an active connected account for a given toolkit.
 */
export async function isToolConnected(
  userId: string,
  toolkitSlug: string
): Promise<boolean> {
  try {
    const accounts = await composioClient.connectedAccounts.list({
      userIds: [userId],
      toolkitSlugs: [toolkitSlug],
    });
    return accounts.items.some(
      (account) => account.status === "ACTIVE"
    );
  } catch {
    return false;
  }
}

/**
 * Initiate a Composio Connect Link for a user to connect their account.
 * Returns a `ConnectionRequest` with a `redirectUrl` the user should visit.
 *
 * The `authConfigId` can be obtained from the Composio dashboard for each toolkit,
 * or you can use the default auth config by looking it up via `composioClient.toolkits`.
 */
export async function initiateConnection(
  userId: string,
  authConfigId: string,
  callbackUrl: string
) {
  const connectionRequest = await composioClient.connectedAccounts.link(
    userId,
    authConfigId,
    { callbackUrl }
  );
  return connectionRequest;
}

/**
 * Get Composio tools for a user, formatted for the Vercel AI SDK.
 * Pass the returned tools directly to `generateText({ tools })` or `streamText({ tools })`.
 *
 * @example
 * ```ts
 * import { generateText } from "ai";
 * import { anthropic } from "@ai-sdk/anthropic";
 * import { getToolsForUser } from "@/lib/composio";
 *
 * const tools = await getToolsForUser("user_123", ["gmail", "googlesheets"]);
 * const result = await generateText({
 *   model: anthropic("claude-sonnet-4-5-20250929"),
 *   tools,
 *   prompt: "Search for YC W25 companies and add them to a Google Sheet",
 * });
 * ```
 */
export async function getToolsForUser(
  userId: string,
  toolkitSlugs: string[]
) {
  return composioClient.tools.get(userId, { toolkits: toolkitSlugs });
}

/**
 * Create a Composio tool router session for a user with specific toolkits.
 * The tool router handles connection management and provides all tools for the session.
 *
 * Returns a session object with:
 * - `sessionId`: unique session identifier
 * - `tools()`: returns all tools formatted for Vercel AI SDK
 * - `authorize()`: handle missing connections
 * - `toolkits()`: check toolkit connection states
 */
export async function createToolRouterSession(
  userId: string,
  toolkitSlugs: string[]
) {
  const session = await composioClient.toolRouter.create(userId, {
    toolkits: toolkitSlugs,
    manageConnections: true,
  });
  return session;
}

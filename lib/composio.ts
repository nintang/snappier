import { Composio } from "@composio/core";
import { VercelProvider } from "@composio/vercel";

/**
 * Maps internal tool IDs (from process-presenter.ts TOOL_DEFINITIONS)
 * to Composio toolkit slugs used by the Composio API.
 */
export const TOOL_TO_COMPOSIO_APP: Record<string, string> = {
  gmail: "gmail",
  "google-sheets": "googlesheets",
  slack: "slack",
  notion: "notion",
  salesforce: "salesforce",
  xero: "xero",
  github: "github",
};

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
 * Look up the Composio toolkit slug for a given internal tool ID.
 * Returns `null` if the tool has no Composio mapping.
 */
export function getComposioAppSlug(toolId: string): string | null {
  return TOOL_TO_COMPOSIO_APP[toolId] ?? null;
}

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

import { convertToModelMessages, streamText, type UIMessage } from "ai";
import { createGateway } from "@ai-sdk/gateway";

export const maxDuration = 30;

export async function POST(req: Request) {
  const apiKey = process.env.AI_GATEWAY_API_KEY;
  if (!apiKey) {
    return new Response("AI_GATEWAY_API_KEY is not configured.", { status: 500 });
  }

  const { messages, workflowContext }: { messages: UIMessage[]; workflowContext?: string } =
    await req.json();
  const gateway = createGateway({ apiKey });

  let system =
    "You are a helpful workflow assistant embedded in a workflow studio. You help users understand, debug, and improve their automated workflows. Keep responses concise and actionable.";

  if (workflowContext) {
    system += `\n\nHere is the user's current workflow context:\n\n${workflowContext}`;
  }

  const result = streamText({
    model: gateway("anthropic/claude-sonnet-4-5-20250929"),
    system,
    messages: await convertToModelMessages(messages),
  });

  return result.toUIMessageStreamResponse();
}

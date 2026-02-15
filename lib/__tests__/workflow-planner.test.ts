import { describe, expect, it } from "vitest";

import type { ProcessPayload } from "@/lib/process-store";
import { RECORDED_SCREEN_OUTPUT_FIXTURE } from "@/lib/__tests__/fixtures/recorded-screen-output.fixture";
import { planGeneratedWorkflow } from "@/lib/workflow-planner";

function makePayloadWithAiStep(stepDescription: string): ProcessPayload {
  const payload = JSON.parse(
    JSON.stringify(RECORDED_SCREEN_OUTPUT_FIXTURE)
  ) as ProcessPayload;
  payload.aiSteps = [
    {
      kind: "Search",
      title: "Search web",
      description: stepDescription,
    },
  ];
  return payload;
}

describe("planGeneratedWorkflow", () => {
  it("builds a ready workflow when required fields can be defaulted", async () => {
    const payload = makePayloadWithAiStep('Search for "treehacks demos" on the web');

    const model = await planGeneratedWorkflow({
      processId: "process-1",
      payload,
      fetchTools: async () => [
        {
          slug: "WEB_SEARCH",
          name: "Web Search",
          description: "Search the web for results",
          toolkitSlug: "google",
          inputSchema: {
            type: "object",
            required: ["query"],
            properties: {
              query: { type: "string" },
            },
          },
        },
      ],
      now: new Date("2026-02-15T00:02:00.000Z"),
    });

    expect(model.status).toBe("ready");
    expect(model.nodes).toHaveLength(1);
    expect(model.nodes[0]?.actionId).toBe("WEB_SEARCH");
    expect(model.nodes[0]?.defaults.query).toContain("treehacks demos");
    expect(model.unresolvedVariables).toHaveLength(0);
  });

  it("marks workflow as draft when required inputs remain unresolved", async () => {
    const payload = makePayloadWithAiStep("Send update to the team");

    const model = await planGeneratedWorkflow({
      processId: "process-2",
      payload,
      fetchTools: async () => [
        {
          slug: "SLACK_SEND_MESSAGE",
          name: "Slack Send Message",
          description: "Send a message to a slack channel",
          toolkitSlug: "slack",
          inputSchema: {
            type: "object",
            required: ["channel", "message"],
            properties: {
              channel: { type: "string" },
              message: { type: "string" },
            },
          },
        },
      ],
    });

    expect(model.status).toBe("draft");
    expect(model.nodes).toHaveLength(1);
    expect(model.nodes[0]?.unresolvedInputs).toContain("channel");
    expect(model.nodes[0]?.defaults.message).toContain("Send update to the team");
    expect(model.unresolvedVariables).toContain("node-1.channel");
  });

  it("stays not_configured when no matching tools are found", async () => {
    const payload = makePayloadWithAiStep("Analyze dashboard activity");

    const model = await planGeneratedWorkflow({
      processId: "process-3",
      payload,
      fetchTools: async () => [],
    });

    expect(model.status).toBe("not_configured");
    expect(model.nodes).toHaveLength(1);
    expect(model.nodes[0]?.actionId).toBeNull();
    expect(model.nodes[0]?.unresolvedInputs).toContain("tool_selection");
  });

  it("prefers toolkit-matching tools when step text names an app", async () => {
    const payload = makePayloadWithAiStep("Post follow-up in Slack channel #finance");

    const model = await planGeneratedWorkflow({
      processId: "process-4",
      payload,
      fetchTools: async () => [
        {
          slug: "ABLY_PUBLISH_MESSAGE_TO_CHANNEL",
          name: "Publish message",
          description: "Send message to channel",
          toolkitSlug: "ably",
          inputSchema: {
            type: "object",
            required: ["channel_id", "message_data"],
            properties: {
              channel_id: { type: "string" },
              message_data: { type: "string" },
            },
          },
        },
        {
          slug: "SLACK_SENDS_A_MESSAGE_TO_A_SLACK_CHANNEL",
          name: "Send message to Slack channel",
          description: "Post text in a slack channel",
          toolkitSlug: "slack",
          inputSchema: {
            type: "object",
            required: ["channel", "text"],
            properties: {
              channel: { type: "string" },
              text: { type: "string" },
            },
          },
        },
      ],
    });

    expect(model.nodes).toHaveLength(1);
    expect(model.nodes[0]?.toolId).toBe("slack");
    expect(model.nodes[0]?.actionId).toBe("SLACK_SENDS_A_MESSAGE_TO_A_SLACK_CHANNEL");
  });
});

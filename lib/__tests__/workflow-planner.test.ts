import { describe, expect, it } from "vitest";

import {
  createDefaultProcessAnalysisState,
  type ProcessPayload,
} from "@/lib/process-store";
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
  payload.analysis = createDefaultProcessAnalysisState({
    hasVideo: Boolean(payload.video),
    hasAiSteps: true,
  });
  return payload;
}

describe("planGeneratedWorkflow", () => {
  it("stays not_configured when no matching tools are found", async () => {
    const payload = makePayloadWithAiStep("Analyze dashboard activity");

    const model = await planGeneratedWorkflow({
      processId: "process-3",
      payload,
      fetchTools: async () => [],
    });

    expect(model.status).toBe("not_configured");
    expect(model.nodes.length).toBeGreaterThanOrEqual(1);
    expect(model.nodes[0]?.actionId).toBeNull();
    expect(model.nodes[0]?.unresolvedInputs).toContain("tool_selection");
  });

  it("falls back to summary steps when no API key is set", async () => {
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

    // Without AI_GATEWAY_API_KEY the LLM call is skipped, falling back to summary steps
    expect(model.nodes.length).toBeGreaterThanOrEqual(1);
    expect(model.nodes[0]?.title).toBeTruthy();
    expect(model.nodes[0]?.description).toBeTruthy();
  });

  it("returns empty workflow for empty activities", async () => {
    const payload: ProcessPayload = {
      sourceTabId: null,
      startedAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:01:00.000Z",
      note: "",
      video: null,
      activities: [],
      trace: null,
      aiSteps: null,
      analysis: createDefaultProcessAnalysisState({
        hasVideo: false,
        hasAiSteps: false,
      }),
    };

    const model = await planGeneratedWorkflow({
      processId: "process-empty",
      payload,
      fetchTools: async () => [],
    });

    expect(model.status).toBe("not_configured");
    expect(model.nodes).toHaveLength(0);
  });

  it("builds fallback nodes from ai steps when activities are empty", async () => {
    const payload: ProcessPayload = {
      sourceTabId: null,
      startedAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:01:00.000Z",
      note: "video-only",
      video: null,
      activities: [],
      trace: null,
      aiSteps: [
        {
          kind: "Navigate",
          title: "Open docs",
          description: "Navigate to docs.google.com",
          pageUrl: "https://docs.google.com/",
        },
      ],
      analysis: createDefaultProcessAnalysisState({
        hasVideo: false,
        hasAiSteps: true,
      }),
    };

    const model = await planGeneratedWorkflow({
      processId: "process-ai-only",
      payload,
      fetchTools: async () => [],
    });

    expect(model.status).toBe("not_configured");
    expect(model.nodes.length).toBeGreaterThan(0);
    expect(model.nodes[0]?.title).toBe("Navigate");
  });

  it("produces edges linking sequential nodes", async () => {
    const payload = JSON.parse(
      JSON.stringify(RECORDED_SCREEN_OUTPUT_FIXTURE)
    ) as ProcessPayload;
    payload.aiSteps = [
      { kind: "Navigate", title: "Open page", description: "Navigate to youtube.com" },
      { kind: "Search", title: "Search", description: 'Search for "cats"' },
      { kind: "Click", title: "Click result", description: "Click on first result" },
    ];
    payload.analysis = createDefaultProcessAnalysisState({
      hasVideo: Boolean(payload.video),
      hasAiSteps: true,
    });

    const model = await planGeneratedWorkflow({
      processId: "process-edges",
      payload,
      fetchTools: async () => [],
    });

    expect(model.nodes.length).toBeGreaterThanOrEqual(3);
    expect(model.edges.length).toBe(model.nodes.length - 1);
    for (let i = 0; i < model.edges.length; i++) {
      expect(model.edges[i]?.source).toBe(model.nodes[i]?.id);
      expect(model.edges[i]?.target).toBe(model.nodes[i + 1]?.id);
    }
  });

  it("does not synthesize loops without LLM loopGroup tags", async () => {
    const payload = JSON.parse(
      JSON.stringify(RECORDED_SCREEN_OUTPUT_FIXTURE)
    ) as ProcessPayload;
    payload.aiSteps = [
      { kind: "Click", title: "Open result", description: "Open result row 1" },
      { kind: "Type", title: "Copy title", description: 'Copy title into "notes"' },
      { kind: "Click", title: "Open result", description: "Open result row 2" },
      { kind: "Type", title: "Copy title", description: 'Copy title into "notes"' },
    ];
    payload.analysis = createDefaultProcessAnalysisState({
      hasVideo: Boolean(payload.video),
      hasAiSteps: true,
    });

    const model = await planGeneratedWorkflow({
      processId: "process-loop",
      payload,
      fetchTools: async () => [],
    });

    const loopNode = model.nodes.find((node) => node.nodeType === "loop_for_each");
    expect(loopNode).toBeUndefined();
    expect(model.edges.every((edge) => edge.kind === "sequence")).toBe(true);
  });
});

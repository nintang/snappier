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
    expect(model.nodes[0]?.title).toBe("Open docs");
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

  it("drops browser-mechanics noise from fallback planning signals", async () => {
    const payload: ProcessPayload = {
      sourceTabId: null,
      startedAt: "2026-02-15T11:30:58.334Z",
      completedAt: "2026-02-15T11:32:00.700Z",
      note: "plants-to-sheets",
      video: null,
      activities: [],
      trace: null,
      aiSteps: [
        {
          kind: "Search",
          title: "Switch to Google Search tab",
          description: 'Clicked on "Google Chrome Tab" at "www.google.com/".',
        },
        {
          kind: "Search",
          title: "Type search query",
          description: 'Typed on "Google Search Bar" at "www.google.com/".',
        },
        {
          kind: "Search",
          title: "Select search suggestion",
          description: 'Clicked on "Autocomplete suggestion \'plants in africa\'" at "www.google.com/".',
        },
        {
          kind: "Click",
          title: "Create new spreadsheet",
          description: 'Clicked on "Blank spreadsheet button" at "docs.google.com/spreadsheets/u/0/".',
        },
        {
          kind: "Click",
          title: "Close Gemini pop-up",
          description: 'Clicked on "Close button (X)" at "docs.google.com/spreadsheets/d/...".',
        },
        {
          kind: "Action",
          title: "Copy plant name",
          description: "Highlighted on \"Text 'ACER CAMPESTRE - HEDGING'\".",
        },
        {
          kind: "Type",
          title: "Paste plant name",
          description: 'Pasted on "Cell A2" at "docs.google.com/spreadsheets/d/...".',
        },
        {
          kind: "Click",
          title: "Stop Recording",
          description: 'Clicked on "Stop Recording Button" at "app.snappier.com/".',
        },
      ],
      analysis: createDefaultProcessAnalysisState({
        hasVideo: false,
        hasAiSteps: true,
      }),
    };

    const previousGateway = process.env.AI_GATEWAY_API_KEY;
    delete process.env.AI_GATEWAY_API_KEY;
    try {
      const model = await planGeneratedWorkflow({
        processId: "process-noise",
        payload,
        fetchTools: async () => [],
      });

      const descriptions = model.nodes.map((node) => node.description.toLowerCase());
      expect(descriptions.some((value) => value.includes("stop recording"))).toBe(false);
      expect(descriptions.some((value) => value.includes("autocomplete suggestion"))).toBe(false);
      expect(descriptions.some((value) => value.includes("close button"))).toBe(false);
      expect(descriptions.some((value) => value.includes("blank spreadsheet"))).toBe(true);
      expect(descriptions.some((value) => value.includes("acer campestre"))).toBe(true);
    } finally {
      process.env.AI_GATEWAY_API_KEY = previousGateway;
    }
  });

  it("filters Switch Tab kind in fallback path", async () => {
    const payload = makePayloadWithAiStep("Placeholder");
    payload.aiSteps = [
      {
        kind: "Switch Tab",
        title: "Switched to tab 2",
        description: "Switched to tab with Google results.",
        startMs: 0,
      },
      {
        kind: "Action",
        title: "Capture data",
        description: 'Extract "TreeHacks 2026" details.',
        startMs: 1200,
      },
    ];

    const previousGateway = process.env.AI_GATEWAY_API_KEY;
    delete process.env.AI_GATEWAY_API_KEY;
    try {
      const model = await planGeneratedWorkflow({
        processId: "process-switch-tab-filter",
        payload,
        fetchTools: async () => [],
      });

      expect(model.nodes).toHaveLength(1);
      expect(model.nodes[0]?.description.toLowerCase()).toContain("treehacks 2026");
      expect(model.nodes[0]?.description.toLowerCase()).not.toContain("switched to tab");
    } finally {
      process.env.AI_GATEWAY_API_KEY = previousGateway;
    }
  });

  it("preserves up to 20 planning signals", async () => {
    const payload = makePayloadWithAiStep("Placeholder");
    payload.aiSteps = Array.from({ length: 18 }, (_, index) => ({
      kind: "Action",
      title: `Step ${index + 1}`,
      description: `Perform action number ${index + 1}`,
      startMs: index * 1500,
    }));

    const previousGateway = process.env.AI_GATEWAY_API_KEY;
    delete process.env.AI_GATEWAY_API_KEY;
    try {
      const model = await planGeneratedWorkflow({
        processId: "process-18-signals",
        payload,
        fetchTools: async () => [],
      });

      expect(model.nodes).toHaveLength(18);
    } finally {
      process.env.AI_GATEWAY_API_KEY = previousGateway;
    }
  });

  it("deduplicates temporally close same-kind actions", async () => {
    const payload = makePayloadWithAiStep("Placeholder");
    payload.aiSteps = [
      {
        kind: "Click",
        title: "Open company page",
        description: "Click company page result",
        startMs: 1000,
      },
      {
        kind: "Click",
        title: "Open company page",
        description: "Click company page result again",
        startMs: 1180,
      },
      {
        kind: "Click",
        title: "Open profile",
        description: "Click profile details",
        startMs: 1600,
      },
    ];

    const previousGateway = process.env.AI_GATEWAY_API_KEY;
    delete process.env.AI_GATEWAY_API_KEY;
    try {
      const model = await planGeneratedWorkflow({
        processId: "process-dedupe",
        payload,
        fetchTools: async () => [],
      });

      expect(model.nodes).toHaveLength(2);
    } finally {
      process.env.AI_GATEWAY_API_KEY = previousGateway;
    }
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  generateObject: vi.fn(),
  createGateway: vi.fn(),
  detectToolsForProcess: vi.fn(),
  deriveToolkitSlugsFromUrls: vi.fn(),
}));

vi.mock("ai", () => ({
  generateObject: mocked.generateObject,
}));

vi.mock("@ai-sdk/gateway", () => ({
  createGateway: mocked.createGateway,
}));

vi.mock("@/lib/tools", () => ({
  detectToolsForProcess: mocked.detectToolsForProcess,
  deriveToolkitSlugsFromUrls: mocked.deriveToolkitSlugsFromUrls,
}));

import type { ProcessPayload } from "@/lib/process-store";
import { planGeneratedWorkflow } from "@/lib/workflow-planner";
import { LINKEDIN_TO_SHEETS_RECORDING_FIXTURE } from "@/lib/__tests__/fixtures/linkedin-to-sheets-recording.fixture";

const previousApiGatewayKey = process.env.AI_GATEWAY_API_KEY;

const plannerTools = [
  {
    slug: "LINKEDIN_SEARCH_PEOPLE",
    name: "LinkedIn Search People",
    description: "Search LinkedIn people by query and filters.",
    toolkitSlug: "linkedin",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", description: "Search query string" },
      },
    },
  },
  {
    slug: "LINKEDIN_GET_PROFILE",
    name: "LinkedIn Get Profile",
    description: "Fetch profile fields for a LinkedIn profile URL.",
    toolkitSlug: "linkedin",
    inputSchema: {
      type: "object",
      required: ["profile_url"],
      properties: {
        profile_url: { type: "string", description: "LinkedIn profile URL" },
      },
    },
  },
  {
    slug: "GOOGLESHEETS_ADD_ROW",
    name: "Google Sheets Add Row",
    description: "Append a row to a Google Sheet.",
    toolkitSlug: "googlesheets",
    inputSchema: {
      type: "object",
      required: ["spreadsheet_id", "sheet_name", "values"],
      properties: {
        spreadsheet_id: { type: "string" },
        sheet_name: { type: "string" },
        values: { type: "array" },
      },
    },
  },
];

describe("workflow planner: LinkedIn to Sheets real-world fixture", () => {
  beforeEach(() => {
    process.env.AI_GATEWAY_API_KEY = "test-gateway-key";

    mocked.createGateway.mockReturnValue(() => "google/gemini-3-flash");
    mocked.detectToolsForProcess.mockResolvedValue([
      {
        id: "linkedin",
        name: "LinkedIn",
        category: "Sales",
        description: "LinkedIn toolkit",
        icon: "",
        logo: "",
      },
      {
        id: "googlesheets",
        name: "Google Sheets",
        category: "Productivity",
        description: "Google Sheets toolkit",
        icon: "",
        logo: "",
      },
    ]);
    mocked.deriveToolkitSlugsFromUrls.mockResolvedValue(["linkedin", "googlesheets"]);

    mocked.generateObject
      .mockResolvedValueOnce({
        object: {
          goal: "Collect LinkedIn prospects into Google Sheets.",
          cleanedSteps: [
            {
              title: "Search LinkedIn prospects",
              description: 'Search LinkedIn for "growth marketer new york".',
              intent: "Find matching prospects.",
            },
            {
              title: "Extract profile details",
              description: "Capture name, headline, and profile URL for each result.",
              intent: "Build row data for each prospect.",
              repeatGroup: "prospects",
            },
            {
              title: "Append lead row",
              description: 'Append each prospect to sheet "Prospects".',
              intent: "Store prospects in the spreadsheet.",
              repeatGroup: "prospects",
            },
          ],
          assumptions: ["Google Sheets destination already exists or will be created."],
          droppedNoise: ["Tab switching between LinkedIn and Sheets."],
        },
      })
      .mockResolvedValueOnce({
        object: {
          steps: [
            {
              title: "Find LinkedIn prospects",
              description: 'Search LinkedIn people for "growth marketer new york".',
              toolIndex: 0,
              inputs: {
                query: "growth marketer new york",
              },
            },
            {
              title: "Extract profile details",
              description: 'Get "name", "headline", and "profile_url" for each prospect.',
              toolIndex: 1,
              loopGroup: "prospects",
              inputs: {
                profile_url: "{{item.profile_url}}",
              },
            },
            {
              title: "Append lead to sheet",
              description: 'Add each lead to Google Sheet "Prospects".',
              toolIndex: 2,
              loopGroup: "prospects",
              inputs: {
                spreadsheet_id: "1abcProspectsSheet",
                sheet_name: "Prospects",
                values: ["{{item.name}}", "{{item.headline}}", "{{item.profile_url}}"],
              },
            },
          ],
        },
      });
  });

  afterEach(() => {
    mocked.generateObject.mockReset();
    mocked.createGateway.mockReset();
    mocked.detectToolsForProcess.mockReset();
    mocked.deriveToolkitSlugsFromUrls.mockReset();
    process.env.AI_GATEWAY_API_KEY = previousApiGatewayKey;
  });

  it("compares recording intent to generated Composio workflow and produces a looped draft", async () => {
    const payload = JSON.parse(
      JSON.stringify(LINKEDIN_TO_SHEETS_RECORDING_FIXTURE)
    ) as ProcessPayload;

    const model = await planGeneratedWorkflow({
      processId: "real-linkedin-recording",
      payload,
      fetchTools: async () => plannerTools,
      now: new Date("2026-02-15T10:00:00.000Z"),
    });

    const actionNodes = model.nodes.filter((node) => node.nodeType === "action");
    expect(actionNodes).toHaveLength(3);
    expect(actionNodes.map((node) => node.actionId)).toEqual([
      "LINKEDIN_SEARCH_PEOPLE",
      "LINKEDIN_GET_PROFILE",
      "GOOGLESHEETS_ADD_ROW",
    ]);
    expect(actionNodes.map((node) => node.toolId)).toEqual([
      "linkedin",
      "linkedin",
      "googlesheets",
    ]);

    expect(actionNodes[0]?.description.toLowerCase()).toContain("linkedin");
    expect(actionNodes[2]?.description.toLowerCase()).toContain("sheet");

    const loopNode = model.nodes.find((node) => node.nodeType === "loop_for_each");
    expect(loopNode).toBeDefined();
    const loopNodeId = loopNode?.id;
    if (!loopNodeId) {
      throw new Error("Expected loop node id to be present.");
    }

    expect(loopNode?.requiredInputs).toContain("items");
    expect(loopNode?.control?.itemAlias).toBe("item");
    expect(model.edges.some((edge) => edge.kind === "loop_body" && edge.source === loopNodeId)).toBe(
      true
    );
    expect(model.edges.some((edge) => edge.kind === "loop_next")).toBe(true);
    expect(model.edges.some((edge) => edge.kind === "loop_done" && edge.source === loopNodeId)).toBe(
      true
    );

    // The planner should produce a near-runnable draft: only loop input binding remains unresolved.
    expect(model.status).toBe("draft");
    expect(model.unresolvedVariables).toEqual(
      expect.arrayContaining([`${loopNodeId}.items`])
    );
    expect(model.metadata.reason.toLowerCase()).toContain("loop");
  });
});

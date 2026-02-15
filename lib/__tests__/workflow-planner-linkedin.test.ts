import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  generateObject: vi.fn(),
  createGateway: vi.fn(),
  detectToolsForProcess: vi.fn(),
  deriveToolkitSlugsFromUrls: vi.fn(),
  getToolkitCatalogForLLM: vi.fn(),
  getToolkits: vi.fn(),
  composioGetRawComposioTools: vi.fn(),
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
  getToolkitCatalogForLLM: mocked.getToolkitCatalogForLLM,
  getToolkits: mocked.getToolkits,
}));

vi.mock("@/lib/composio", () => ({
  composioClient: {
    tools: {
      getRawComposioTools: mocked.composioGetRawComposioTools,
    },
  },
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
    mocked.getToolkitCatalogForLLM.mockResolvedValue([]);
    mocked.getToolkits.mockResolvedValue([]);
    mocked.composioGetRawComposioTools.mockResolvedValue([]);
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
    mocked.getToolkitCatalogForLLM.mockReset();
    mocked.getToolkits.mockReset();
    mocked.composioGetRawComposioTools.mockReset();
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

describe("workflow planner advanced LLM behaviors", () => {
  beforeEach(() => {
    process.env.AI_GATEWAY_API_KEY = "test-gateway-key";
    mocked.createGateway.mockReturnValue(() => "google/gemini-3-flash");
    mocked.detectToolsForProcess.mockResolvedValue([]);
    mocked.deriveToolkitSlugsFromUrls.mockResolvedValue([]);
    mocked.getToolkitCatalogForLLM.mockResolvedValue([]);
    mocked.getToolkits.mockResolvedValue([]);
    mocked.composioGetRawComposioTools.mockResolvedValue([]);
  });

  afterEach(() => {
    mocked.generateObject.mockReset();
    mocked.createGateway.mockReset();
    mocked.detectToolsForProcess.mockReset();
    mocked.deriveToolkitSlugsFromUrls.mockReset();
    mocked.getToolkitCatalogForLLM.mockReset();
    mocked.getToolkits.mockReset();
    mocked.composioGetRawComposioTools.mockReset();
    process.env.AI_GATEWAY_API_KEY = previousApiGatewayKey;
  });

  it("detects multiple loop regions", async () => {
    mocked.generateObject
      .mockResolvedValueOnce({
        object: {
          goal: "Collect leads and company details.",
          cleanedSteps: [
            {
              title: "Find prospects",
              description: "Search LinkedIn prospects.",
              intent: "Get profile candidates.",
            },
            {
              title: "Read profile details",
              description: "Read each profile.",
              intent: "Gather lead fields.",
              repeatGroup: "prospects",
            },
            {
              title: "Append prospect row",
              description: "Write each lead row.",
              intent: "Persist lead rows.",
              repeatGroup: "prospects",
            },
            {
              title: "Find companies",
              description: "Search company records.",
              intent: "Get company candidates.",
            },
            {
              title: "Append company row",
              description: "Write each company row.",
              intent: "Persist company rows.",
              repeatGroup: "companies",
            },
            {
              title: "Tag company row",
              description: "Tag each company row.",
              intent: "Finalize company rows.",
              repeatGroup: "companies",
            },
          ],
          assumptions: [],
          droppedNoise: [],
        },
      })
      .mockResolvedValueOnce({
        object: {
          steps: [
            {
              title: "Find prospects",
              description: "Search prospects",
              toolIndex: 0,
              inputs: {},
            },
            {
              title: "Read profile",
              description: "Read profile data",
              toolIndex: 1,
              loopGroup: "prospects",
              inputs: {},
            },
            {
              title: "Append prospect row",
              description: "Write prospect row",
              toolIndex: 2,
              loopGroup: "prospects",
              inputs: {},
            },
            {
              title: "Find companies",
              description: "Search companies",
              toolIndex: 3,
              inputs: {},
            },
            {
              title: "Append company row",
              description: "Write company row",
              toolIndex: 4,
              loopGroup: "companies",
              inputs: {},
            },
            {
              title: "Tag company row",
              description: "Tag company row",
              toolIndex: 5,
              loopGroup: "companies",
              inputs: {},
            },
          ],
        },
      });

    const tools = [
      {
        slug: "LINKEDIN_SEARCH_PEOPLE",
        name: "LinkedIn Search People",
        description: "Search people.",
        toolkitSlug: "linkedin",
        inputSchema: { type: "object", properties: {} },
      },
      {
        slug: "LINKEDIN_GET_PROFILE",
        name: "LinkedIn Get Profile",
        description: "Get profile data.",
        toolkitSlug: "linkedin",
        inputSchema: { type: "object", properties: {} },
      },
      {
        slug: "GOOGLESHEETS_ADD_ROW",
        name: "Google Sheets Add Row",
        description: "Append row.",
        toolkitSlug: "googlesheets",
        inputSchema: { type: "object", properties: {} },
      },
      {
        slug: "COMPANY_SEARCH",
        name: "Company Search",
        description: "Search company data.",
        toolkitSlug: "apollo",
        inputSchema: { type: "object", properties: {} },
      },
      {
        slug: "GOOGLESHEETS_ADD_COMPANY_ROW",
        name: "Google Sheets Add Company Row",
        description: "Append company row.",
        toolkitSlug: "googlesheets",
        inputSchema: { type: "object", properties: {} },
      },
      {
        slug: "GOOGLESHEETS_TAG_COMPANY_ROW",
        name: "Google Sheets Tag Company Row",
        description: "Tag company row.",
        toolkitSlug: "googlesheets",
        inputSchema: { type: "object", properties: {} },
      },
    ];

    const payload = JSON.parse(
      JSON.stringify(LINKEDIN_TO_SHEETS_RECORDING_FIXTURE)
    ) as ProcessPayload;
    const model = await planGeneratedWorkflow({
      processId: "multi-loop-recording",
      payload,
      fetchTools: async () => tools,
      now: new Date("2026-02-15T10:00:00.000Z"),
    });

    const loopNodes = model.nodes.filter((node) => node.nodeType === "loop_for_each");
    expect(loopNodes).toHaveLength(2);
    expect(model.edges.filter((edge) => edge.kind === "loop_body")).toHaveLength(2);
    expect(model.edges.filter((edge) => edge.kind === "loop_done")).toHaveLength(2);
  });

  it("wires output bindings as expression defaults", async () => {
    mocked.generateObject
      .mockResolvedValueOnce({
        object: {
          goal: "Search and extract article details.",
          cleanedSteps: [
            {
              title: "Search pages",
              description: "Find pages to read.",
              intent: "Get source URLs.",
            },
            {
              title: "Extract content",
              description: "Extract article body.",
              intent: "Read article content.",
            },
          ],
          assumptions: [],
          droppedNoise: [],
        },
      })
      .mockResolvedValueOnce({
        object: {
          steps: [
            {
              title: "Search pages",
              description: "Search pages for treehacks announcements",
              toolIndex: 0,
              inputs: {
                query: "treehacks announcements",
              },
              outputBindings: [
                {
                  sourceField: "url",
                  targetNodeId: "node-2",
                  targetField: "url",
                },
              ],
            },
            {
              title: "Extract content",
              description: "Extract page details",
              toolIndex: 1,
              inputs: {},
            },
          ],
        },
      });

    const payload = JSON.parse(
      JSON.stringify(LINKEDIN_TO_SHEETS_RECORDING_FIXTURE)
    ) as ProcessPayload;
    const model = await planGeneratedWorkflow({
      processId: "binding-recording",
      payload,
      fetchTools: async () => [
        {
          slug: "TAVILY_TAVILY_SEARCH",
          name: "Tavily Search",
          description: "Search the web.",
          toolkitSlug: "tavily",
          inputSchema: {
            type: "object",
            required: ["query"],
            properties: {
              query: { type: "string" },
            },
          },
        },
        {
          slug: "TAVILY_TAVILY_EXTRACT",
          name: "Tavily Extract",
          description: "Extract URL content.",
          toolkitSlug: "tavily",
          inputSchema: {
            type: "object",
            required: ["url"],
            properties: {
              url: { type: "string" },
            },
          },
        },
      ],
      now: new Date("2026-02-15T10:00:00.000Z"),
    });

    const extractNode = model.nodes.find((node) => node.id === "node-2");
    expect(extractNode?.defaults.url).toBe("{{node-1.result.url}}");
    expect(extractNode?.unresolvedInputs).not.toContain("url");
    expect(model.variables.some((variable) => variable.key === "node-2.url" && variable.source === "expression")).toBe(true);
  });

  it("extracts multiple quoted values with smart key matching", async () => {
    mocked.generateObject
      .mockResolvedValueOnce({
        object: {
          goal: "Search and fetch a URL.",
          cleanedSteps: [
            {
              title: "Search with URL",
              description: 'Search for "treehacks founders" and open "https://treehacks.com".',
              intent: "Use both query and URL values.",
            },
          ],
          assumptions: [],
          droppedNoise: [],
        },
      })
      .mockResolvedValueOnce({
        object: {
          steps: [
            {
              title: "Search with URL",
              description: 'Search for "treehacks founders" and open "https://treehacks.com".',
              toolIndex: 0,
              inputs: {},
            },
          ],
        },
      });

    const payload = JSON.parse(
      JSON.stringify(LINKEDIN_TO_SHEETS_RECORDING_FIXTURE)
    ) as ProcessPayload;
    const model = await planGeneratedWorkflow({
      processId: "quoted-values-recording",
      payload,
      fetchTools: async () => [
        {
          slug: "WEB_SEARCH_AND_FETCH",
          name: "Web Search and Fetch",
          description: "Search by query and fetch URL.",
          toolkitSlug: "web",
          inputSchema: {
            type: "object",
            required: ["query", "url"],
            properties: {
              query: { type: "string" },
              url: { type: "string" },
            },
          },
        },
      ],
      now: new Date("2026-02-15T10:00:00.000Z"),
    });

    const node = model.nodes[0];
    expect(node?.defaults.query).toBe("treehacks founders");
    expect(node?.defaults.url).toBe("https://treehacks.com");
  });

  it("reduces Tavily priority when app-specific toolkit is present", async () => {
    mocked.deriveToolkitSlugsFromUrls.mockResolvedValue(["gmail"]);
    mocked.composioGetRawComposioTools.mockResolvedValue([
      {
        slug: "TAVILY_TAVILY_SEARCH",
        name: "Tavily Search",
        description: "Search and extract web content.",
        toolkit: { slug: "tavily" },
        inputParameters: {
          type: "object",
          required: ["query"],
          properties: { query: { type: "string" } },
        },
      },
      {
        slug: "GMAIL_FETCH_THREAD",
        name: "Gmail Fetch Thread",
        description: "Search inbox and fetch Gmail threads.",
        toolkit: { slug: "gmail" },
        inputParameters: {
          type: "object",
          required: ["query"],
          properties: { query: { type: "string" } },
        },
      },
    ]);
    mocked.generateObject
      .mockResolvedValueOnce({
        object: {
          goal: "Search inbox content.",
          cleanedSteps: [
            {
              title: "Search inbox",
              description: 'Search email content for "treehacks".',
              intent: "Find message thread.",
            },
          ],
          assumptions: [],
          droppedNoise: [],
        },
      })
      .mockResolvedValueOnce({
        object: {
          steps: [
            {
              title: "Fetch thread",
              description: "Fetch matching Gmail thread",
              toolIndex: 0,
              inputs: {},
            },
          ],
        },
      });

    const payload = JSON.parse(
      JSON.stringify(LINKEDIN_TO_SHEETS_RECORDING_FIXTURE)
    ) as ProcessPayload;
    payload.aiSteps = [
      {
        kind: "Search",
        title: "Search inbox",
        description: 'Search email content for "treehacks".',
      },
    ];

    const model = await planGeneratedWorkflow({
      processId: "gmail-over-tavily",
      payload,
      now: new Date("2026-02-15T10:00:00.000Z"),
    });

    expect(model.nodes[0]?.actionId).toBe("GMAIL_FETCH_THREAD");
  });
});

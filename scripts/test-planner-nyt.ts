import "dotenv/config";
import { resolve } from "path";
import { config } from "dotenv";

// Load .env.local
config({ path: resolve(process.cwd(), ".env.local") });

import { planGeneratedWorkflow } from "../lib/workflow-planner";
import { createDefaultProcessAnalysisState, type ProcessPayload } from "../lib/process-store";

const payload: ProcessPayload = {
  sourceTabId: null,
  startedAt: "2026-02-15T10:00:00.000Z",
  completedAt: "2026-02-15T10:05:00.000Z",
  note: "nyt-to-gdoc",
  video: null,
  activities: [],
  trace: null,
  aiSteps: [
    {
      kind: "Search",
      title: "Switch to browser tab",
      description: 'Clicked on "Browser tab bar" at "ai.google.dev/gemini-api/docs/vision".',
      pageUrl: "https://ai.google.dev/gemini-api/docs/vision",
    },
    {
      kind: "Search",
      title: "Type in address bar",
      description: 'Typed on "Address bar".',
    },
    {
      kind: "Search",
      title: "Click search result",
      description: 'Clicked on "Google Search result link \'The New York Times - Breaking News...\'" at "www.google.com/search".',
      pageUrl: "https://www.google.com/search",
    },
    {
      kind: "Click",
      title: "Click article headline",
      description: 'Clicked on "Article headline \'Deep in China\'s Mountains, a Nuclear Revival Takes Shape\'" at "www.nytimes.com/".',
      pageUrl: "https://www.nytimes.com/",
    },
    {
      kind: "Navigate",
      title: "Click back button",
      description: 'Clicked on "Browser Back button" at "www.nytimes.com/".',
      pageUrl: "https://www.nytimes.com/",
    },
    {
      kind: "Click",
      title: "Select headline text",
      description: 'Left_click_drag on "Headline text \'Deep in China\'s Mountains, a Nuclear Revival Takes Shape\'" at "www.nytimes.com/".',
      pageUrl: "https://www.nytimes.com/",
    },
    {
      kind: "Navigate",
      title: "Switch tab",
      description: 'Clicked on "Browser tab bar" at "www.nytimes.com/".',
      pageUrl: "https://www.nytimes.com/",
    },
    {
      kind: "Type",
      title: "Type in address bar",
      description: 'Typed on "Address bar".',
    },
    {
      kind: "Type",
      title: "Type in Google Doc",
      description: 'Typed on "Google Doc content area" at "docs.google.com/document/create".',
      pageUrl: "https://docs.google.com/document/create",
    },
    {
      kind: "Type",
      title: "Type in Google Doc",
      description: 'Typed on "Google Doc content area" at "docs.google.com/document/d/...".',
      pageUrl: "https://docs.google.com/document/d/abc123",
    },
  ],
  analysis: createDefaultProcessAnalysisState({
    hasVideo: false,
    hasAiSteps: true,
  }),
};

async function main() {
  console.log("=== Running planGeneratedWorkflow with real LLM calls ===\n");
  console.log(`AI_GATEWAY_API_KEY: ${process.env.AI_GATEWAY_API_KEY ? "set" : "NOT SET"}`);
  console.log(`COMPOSIO_API_KEY: ${process.env.COMPOSIO_API_KEY ? "set" : "NOT SET"}\n`);

  const model = await planGeneratedWorkflow({
    processId: "test-nyt-recording",
    payload,
    now: new Date("2026-02-15T10:10:00.000Z"),
  });

  console.log("\n=== RESULT ===\n");
  console.log(`Status: ${model.status}`);
  console.log(`Nodes: ${model.nodes.length}`);
  console.log(`Edges: ${model.edges.length}`);
  console.log(`Unresolved Variables: ${JSON.stringify(model.unresolvedVariables)}`);
  console.log(`Metadata reason: ${model.metadata?.reason ?? "none"}`);
  console.log(`Tool candidates: ${JSON.stringify(model.metadata?.toolCandidates)}`);

  console.log("\n--- NODES ---");
  for (const node of model.nodes) {
    console.log(`  [${node.nodeType}] ${node.title}`);
    console.log(`    description: ${node.description}`);
    console.log(`    toolId: ${node.toolId ?? "null"}, actionId: ${node.actionId ?? "null"}`);
    console.log(`    defaults: ${JSON.stringify(node.defaults)}`);
    console.log(`    unresolvedInputs: ${JSON.stringify(node.unresolvedInputs)}`);
    console.log("");
  }

  console.log("--- EDGES ---");
  for (const edge of model.edges) {
    console.log(`  ${edge.source} → ${edge.target} (${edge.kind}${edge.label ? `, label: ${edge.label}` : ""})`);
  }

  console.log("\n--- VARIABLES ---");
  for (const v of model.variables) {
    console.log(`  ${v.key}: ${v.valueType} (required: ${v.required}, default: ${JSON.stringify(v.defaultValue)})`);
  }

  console.log("\n=== FULL JSON ===");
  console.log(JSON.stringify(model, null, 2));
}

main().catch((error) => {
  console.error("FAILED:", error);
  process.exit(1);
});

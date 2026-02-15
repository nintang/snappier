import { CustomOpenAIClient, Stagehand } from "@browserbasehq/stagehand";
import OpenAI from "openai";

import {
  appendRunLog,
  markRunCompleted,
  markRunStarted,
  setRunSession,
} from "@/lib/run-store";
import { mapActionsToStagehand } from "@/lib/stagehand-mapper";
import type { SemanticAction } from "@/lib/process-store";
import type { StagehandEvent } from "@/lib/types";

type RunSemanticParams = {
  runId: string;
  semanticActions: SemanticAction[];
};

function toErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "Unknown semantic runner error";
}

export async function runSemanticReplay(params: RunSemanticParams): Promise<void> {
  const events = mapActionsToStagehand(params.semanticActions);
  const projectId = process.env.BROWSERBASE_PROJECT_ID || process.env.BB_PROJECT_ID;
  const openrouterApiKey = process.env.OPENROUTER_API_KEY;
  const browserbaseApiKey = process.env.BROWSERBASE_API_KEY;

  if (!openrouterApiKey || !browserbaseApiKey) {
    throw new Error("Missing OPENROUTER_API_KEY or BROWSERBASE_API_KEY for semantic replay.");
  }

  const openrouterClient = new OpenAI({
    apiKey: openrouterApiKey,
    baseURL: "https://openrouter.ai/api/v1",
  });

  const stagehand = new Stagehand({
    env: "BROWSERBASE",
    apiKey: browserbaseApiKey,
    projectId,
    llmClient: new CustomOpenAIClient({
      modelName: "openai/gpt-4o-mini",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: openrouterClient as any,
    }),
  });

  try {
    await stagehand.init();
    const sessionId = stagehand.browserbaseSessionId || null;
    const sessionUrl = sessionId ? `https://browserbase.com/sessions/${sessionId}` : null;
    await setRunSession(params.runId, { sessionId, sessionUrl });
    await markRunStarted(params.runId, { sessionId, sessionUrl });
    await appendRunLog(params.runId, `Semantic replay started (${events.length} mapped events).`);

    const page = stagehand.context.pages()[0];
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i];
      await appendRunLog(params.runId, `Semantic step ${i + 1}/${events.length}: ${event.type}`);
      await executeSemanticEvent(stagehand, page, event);
    }

    await markRunCompleted(params.runId, "succeeded");
    await appendRunLog(params.runId, "Semantic replay completed.");
  } catch (error) {
    const message = toErrorMessage(error);
    await appendRunLog(params.runId, `Semantic replay failed: ${message}`);
    await markRunCompleted(params.runId, "failed", { errorSummary: message });
    throw error;
  } finally {
    await stagehand.close().catch(() => undefined);
  }
}

async function executeSemanticEvent(
  stagehand: Stagehand,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page: any,
  event: StagehandEvent
) {
  if (event.type === "goto") {
    await page.goto(event.url);
    return;
  }

  if (event.type === "act") {
    await stagehand.act(event.instruction);
    return;
  }

  if (event.type === "extract") {
    await stagehand.extract(event.instruction, event.schema);
  }
}

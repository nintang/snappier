import { NextResponse } from "next/server";
import { Stagehand, CustomOpenAIClient } from "@browserbasehq/stagehand";
import OpenAI from "openai";

import { getProcessResult } from "@/lib/process-store";
import { mapActionsToStagehand } from "@/lib/stagehand-mapper";
import type { StagehandEvent } from "@/lib/types";

export async function POST(request: Request) {
  try {
    const { processId } = (await request.json()) as { processId?: string };

    if (!processId) {
      return NextResponse.json(
        { error: "processId is required" },
        { status: 400 },
      );
    }

    const processData = await getProcessResult(processId);
    if (!processData) {
      return NextResponse.json(
        { error: `Process "${processId}" not found` },
        { status: 404 },
      );
    }

    const semanticActions = processData.trace?.semanticActions ?? [];
    if (semanticActions.length === 0) {
      return NextResponse.json(
        { error: "No semantic actions found for this process" },
        { status: 400 },
      );
    }

    const events = mapActionsToStagehand(semanticActions);

    // ── Initialise Stagehand ──
    const openrouterClient = new OpenAI({
      apiKey: process.env.OPENROUTER_API_KEY,
      baseURL: "https://openrouter.ai/api/v1",
    });

    const stagehand = new Stagehand({
      env: "BROWSERBASE",
      apiKey: process.env.BROWSERBASE_API_KEY,
      llmClient: new CustomOpenAIClient({
        modelName: "openai/gpt-4o-mini",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        client: openrouterClient as any,
      }),
    });

    await stagehand.init();

    const sessionId = stagehand.browserbaseSessionId;

    // ── Fire-and-forget: run the replay in the background ──
    runReplay(stagehand, events).catch((err) =>
      console.error(`[run-workflow] replay failed for session ${sessionId}:`, err),
    );

    return NextResponse.json({
      sessionId,
      sessionUrl: `https://browserbase.com/sessions/${sessionId}`,
      eventCount: events.length,
    });
  } catch (err: unknown) {
    console.error("[run-workflow] error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      { status: 500 },
    );
  }
}

// ── Background replay loop ──

async function runReplay(stagehand: Stagehand, events: StagehandEvent[]) {
  const page = stagehand.context.pages()[0];

  try {
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      const step = i + 1;

      console.log(`[replay ${step}/${events.length}] ${event.type}`);

      switch (event.type) {
        case "goto":
          await page.goto(event.url);
          break;
        case "act":
          await stagehand.act(event.instruction);
          break;
        case "extract":
          await stagehand.extract(event.instruction, event.schema);
          break;
      }
    }

    console.log("[replay] complete");
  } finally {
    await stagehand.close();
  }
}

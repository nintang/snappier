import { getProcessResult, type TraceEvent } from "@/lib/process-store";
import { buildTraceEpisodes, computeTraceQuality } from "@/lib/trace-quality";
import { NextResponse } from "next/server";

type Params = {
  params: Promise<{ id: string }>;
};

function buildCompactSample(rawEvents: TraceEvent[], maxSize = 500) {
  if (rawEvents.length <= maxSize) return rawEvents;

  const sampled: TraceEvent[] = [];
  const step = rawEvents.length / maxSize;
  for (let i = 0; i < maxSize; i += 1) {
    const index = Math.min(rawEvents.length - 1, Math.floor(i * step));
    sampled.push(rawEvents[index]);
  }
  return sampled;
}

function collectPagesVisited(rawEvents: TraceEvent[]) {
  const pages = new Set<string>();

  for (const event of rawEvents) {
    if (event.type === "page.navigation" && typeof event.details.toUrl === "string" && event.details.toUrl) {
      // Skip initial tab snapshots — pre-existing tabs at recording start
      if (event.details.trigger === "initial_snapshot") continue;
      pages.add(event.details.toUrl);
      continue;
    }
    if (event.url) {
      pages.add(event.url);
    }
  }

  return Array.from(pages);
}

export async function GET(_: Request, context: Params) {
  const { id } = await context.params;
  const payload = await getProcessResult(id);

  if (!payload) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  if (!payload.trace) {
    return NextResponse.json(
      {
        processId: id,
        summary: {
          startedAt: payload.startedAt,
          completedAt: payload.completedAt,
          totalActions: 0,
          pagesVisited: [],
        },
        semanticActions: [],
        compactRawSample: [],
        quality: {
          unknownAreaRatio: 0,
          domSummaryRatio: 0,
          lowConfidenceActionRatio: 0,
          topUnknownPatterns: [],
        },
        episodes: [],
      },
      { status: 200 }
    );
  }

  const rawEvents = payload.trace.rawEvents;
  const semanticActions = payload.trace.semanticActions;
  const quality = computeTraceQuality(rawEvents, semanticActions);
  const episodes = buildTraceEpisodes(rawEvents, semanticActions, 10000);

  return NextResponse.json({
    processId: id,
    summary: {
      startedAt: payload.trace.startedAt,
      completedAt: payload.trace.completedAt,
      totalActions: semanticActions.length,
      pagesVisited: collectPagesVisited(rawEvents),
    },
    semanticActions,
    compactRawSample: buildCompactSample(rawEvents, 500),
    quality,
    episodes,
  });
}

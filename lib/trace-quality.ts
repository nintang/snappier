import type { SemanticAction, TraceEvent } from "@/lib/process-store";

const LOW_CONFIDENCE_THRESHOLD = 0.65;

export type TraceQuality = {
  unknownAreaRatio: number;
  domSummaryRatio: number;
  lowConfidenceActionRatio: number;
  topUnknownPatterns: string[];
};

export type TraceEpisode = {
  startMs: number;
  endMs: number;
  summary: string;
  tabIds: number[];
  notes: string[];
};

function toRatio(numerator: number, denominator: number) {
  if (!Number.isFinite(denominator) || denominator <= 0) return 0;
  return Number((numerator / denominator).toFixed(4));
}

function toPath(urlValue: string | null) {
  if (!urlValue) return null;
  try {
    const url = new URL(urlValue);
    return `${url.pathname}${url.search}`;
  } catch {
    return urlValue;
  }
}

export function computeTraceQuality(rawEvents: TraceEvent[], semanticActions: SemanticAction[]): TraceQuality {
  const totalEvents = rawEvents.length;
  const unknownAreaCount = rawEvents.filter((event) => event.area === "unknown").length;
  const domSummaryCount = rawEvents.filter((event) => event.type === "page.dom_summary").length;

  const lowConfidenceCount = semanticActions.filter(
    (action) => action.confidence < LOW_CONFIDENCE_THRESHOLD
  ).length;

  const unknownPatternCounts = new Map<string, number>();

  for (const event of rawEvents) {
    if (event.type === "ui.click" && event.area === "unknown") {
      const tag = typeof event.details.tagName === "string" ? event.details.tagName : "unknown-tag";
      const key = `unknown-click:${tag}`;
      unknownPatternCounts.set(key, (unknownPatternCounts.get(key) || 0) + 1);
    }
  }

  for (const action of semanticActions) {
    if (action.kind === "unknown") {
      const path = toPath(action.url) || "unknown-url";
      const key = `unknown-action:${path}`;
      unknownPatternCounts.set(key, (unknownPatternCounts.get(key) || 0) + 1);
    }
  }

  const topUnknownPatterns = Array.from(unknownPatternCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([label, count]) => `${label} (${count})`);

  return {
    unknownAreaRatio: toRatio(unknownAreaCount, totalEvents),
    domSummaryRatio: toRatio(domSummaryCount, totalEvents),
    lowConfidenceActionRatio: toRatio(lowConfidenceCount, semanticActions.length),
    topUnknownPatterns,
  };
}

export function buildTraceEpisodes(
  rawEvents: TraceEvent[],
  semanticActions: SemanticAction[],
  windowMs = 10000
): TraceEpisode[] {
  if (rawEvents.length === 0 && semanticActions.length === 0) return [];

  const maxElapsed = Math.max(
    0,
    ...rawEvents.map((event) => event.elapsedMs),
    ...semanticActions.map((action) => action.endMs)
  );

  const episodes: TraceEpisode[] = [];
  for (let start = 0; start <= maxElapsed; start += windowMs) {
    const end = start + windowMs;
    const bucketEvents = rawEvents.filter((event) => event.elapsedMs >= start && event.elapsedMs < end);
    const bucketActions = semanticActions.filter(
      (action) => action.endMs >= start && action.startMs < end
    );

    if (bucketEvents.length === 0 && bucketActions.length === 0) continue;

    const tabIds = Array.from(new Set(bucketEvents.map((event) => event.tabId))).sort((a, b) => a - b);
    const navigateCount = bucketActions.filter((action) => action.kind === "navigate").length;
    const tabSwitchCount = bucketActions.filter((action) => action.kind === "switch_tab").length;
    const majorClickCount = bucketActions.filter(
      (action) =>
        (action.kind === "click_button" ||
          action.kind === "click_link" ||
          action.kind === "open_menu") &&
        action.confidence >= 0.75
    ).length;
    const lowConfidenceCount = bucketActions.filter(
      (action) => action.confidence < LOW_CONFIDENCE_THRESHOLD
    ).length;

    const summaryParts = [
      navigateCount > 0 ? `${navigateCount} navigation${navigateCount > 1 ? "s" : ""}` : null,
      tabSwitchCount > 0 ? `${tabSwitchCount} tab switch${tabSwitchCount > 1 ? "es" : ""}` : null,
      majorClickCount > 0 ? `${majorClickCount} major click${majorClickCount > 1 ? "s" : ""}` : null,
    ].filter(Boolean);

    const notes: string[] = [];
    if (lowConfidenceCount > 0) {
      notes.push(`${lowConfidenceCount} low-confidence action${lowConfidenceCount > 1 ? "s" : ""}`);
    }
    if (bucketEvents.some((event) => event.area === "unknown")) {
      notes.push("contains unknown-area raw events");
    }

    episodes.push({
      startMs: start,
      endMs: end,
      summary: summaryParts.length > 0 ? summaryParts.join(", ") : "background activity",
      tabIds,
      notes,
    });
  }

  return episodes;
}

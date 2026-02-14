import { describe, expect, it } from "vitest";

import { normalizeRawEvents } from "@/lib/process-store";
import { deriveSemanticActions } from "@/lib/trace-semantics";
import { buildTraceEpisodes, computeTraceQuality } from "@/lib/trace-quality";

const sampleRawSeed = [
  {
    eventId: "evt-1",
    sessionId: "sample-session",
    type: "page.navigation",
    timestamp: "2026-02-14T00:00:00.012Z",
    elapsedMs: 12,
    tabId: 100,
    area: "unknown",
    url: "https://docs.google.com/document/d/AAA/edit?tab=t.0",
    pageTitle: "Doc A",
    target: null,
    selector: null,
    label: null,
    details: { fromUrl: null, toUrl: "https://docs.google.com/document/d/AAA/edit?tab=t.0", trigger: "load" },
  },
  {
    eventId: "evt-2",
    sessionId: "sample-session",
    type: "page.dom_summary",
    timestamp: "2026-02-14T00:00:00.013Z",
    elapsedMs: 13,
    tabId: 100,
    area: "content",
    url: "https://docs.google.com/document/d/AAA/edit?tab=t.0",
    pageTitle: "Doc A",
    target: null,
    selector: null,
    label: null,
    details: {
      interactiveCount: 120,
      formCount: 0,
      headingCount: 0,
      buttonCount: 10,
      linkCount: 3,
      domSignature: "sig-120",
      changeReason: "signature_change",
    },
  },
  {
    eventId: "evt-3",
    sessionId: "sample-session",
    type: "ui.click",
    timestamp: "2026-02-14T00:00:05.729Z",
    elapsedMs: 5729,
    tabId: 100,
    area: "content",
    url: "https://docs.google.com/document/d/AAA/edit?tab=t.0",
    pageTitle: "Doc A",
    target: "div",
    selector: "div:nth-of-type(4)",
    label: "div",
    details: {
      button: 0,
      x: 123,
      y: 456,
      role: null,
      isButton: false,
      isLink: false,
      tagName: "div",
      textSnippet: "",
    },
  },
  {
    eventId: "evt-4",
    sessionId: "sample-session",
    type: "tab.activated",
    timestamp: "2026-02-14T00:00:09.184Z",
    elapsedMs: 9184,
    tabId: 200,
    area: "navigation",
    url: "https://docs.google.com/document/d/BBB/edit?tab=t.0",
    pageTitle: "Doc B",
    target: null,
    selector: null,
    label: null,
    details: { windowId: 1, previousTabId: 100, source: "browser_meta", contextConfidence: 0.86 },
  },
  {
    eventId: "evt-5",
    sessionId: "sample-session",
    type: "ui.click",
    timestamp: "2026-02-14T00:00:10.237Z",
    elapsedMs: 10237,
    tabId: 200,
    area: "content",
    url: "https://docs.google.com/document/d/BBB/edit?tab=t.0",
    pageTitle: "Doc B",
    target: "a",
    selector: "a[href='/help']",
    label: "Help",
    details: {
      button: 0,
      x: 42,
      y: 10,
      role: "link",
      isButton: false,
      isLink: true,
      tagName: "a",
      hrefPath: "/help",
      targetFingerprint: "fp-help",
    },
  },
];

describe("trace quality metrics", () => {
  it("returns non-null quality metrics and episodes for a sample multi-tab trace", () => {
    const rawEvents = normalizeRawEvents(sampleRawSeed, {
      startedAt: "2026-02-14T00:00:00.000Z",
      sessionId: "sample-session",
      defaultTabId: -1,
    });
    const semanticActions = deriveSemanticActions(rawEvents);

    const quality = computeTraceQuality(rawEvents, semanticActions);
    const episodes = buildTraceEpisodes(rawEvents, semanticActions, 10000);

    expect(quality.unknownAreaRatio).toBeGreaterThanOrEqual(0);
    expect(quality.domSummaryRatio).toBeGreaterThan(0);
    expect(quality.lowConfidenceActionRatio).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(quality.topUnknownPatterns)).toBe(true);

    expect(episodes.length).toBeGreaterThan(0);
    expect(episodes[0]?.summary.length).toBeGreaterThan(0);
  });

  it("improves action usefulness by producing known actions from the fixture", () => {
    const rawEvents = normalizeRawEvents(sampleRawSeed, {
      startedAt: "2026-02-14T00:00:00.000Z",
      sessionId: "sample-session",
      defaultTabId: -1,
    });
    const semanticActions = deriveSemanticActions(rawEvents);

    const unknownActions = semanticActions.filter((action) => action.kind === "unknown");
    const knownActions = semanticActions.filter((action) => action.kind !== "unknown");

    expect(knownActions.length).toBeGreaterThan(unknownActions.length);
    expect(semanticActions.some((action) => action.kind === "switch_tab")).toBe(true);
    expect(semanticActions.some((action) => action.kind === "click_link")).toBe(true);
  });
});

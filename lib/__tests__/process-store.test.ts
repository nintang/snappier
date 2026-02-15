import path from "node:path";
import { readFile, rm, writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import {
  createDefaultProcessAnalysisState,
  getProcessResult,
  normalizeAiWorkflowSteps,
  patchProcessAiSteps,
  patchProcessAnalysis,
  normalizeRawEvents,
  normalizeSemanticActions,
  saveProcessResult,
} from "@/lib/process-store";

describe("normalizeRawEvents", () => {
  it("accepts legacy click payloads and preserves compatibility", () => {
    const startedAt = "2026-02-14T00:00:00.000Z";
    const events = normalizeRawEvents(
      [
        {
          eventId: "evt-1",
          sessionId: "session-1",
          type: "ui.click",
          timestamp: "2026-02-14T00:00:01.000Z",
          elapsedMs: 1000,
          tabId: 1,
          url: "https://example.com",
          pageTitle: "Example",
          area: "content",
          target: "button",
          selector: "button:nth-of-type(1)",
          label: "Submit",
          details: {
            button: 0,
            x: 11,
            y: 22,
            role: "button",
            isButton: true,
            isLink: false,
          },
        },
      ],
      { startedAt, sessionId: "session-1", defaultTabId: 1 }
    );

    expect(events).toHaveLength(1);
    const clickEvent = events[0];
    expect(clickEvent.type).toBe("ui.click");
    if (clickEvent.type !== "ui.click") return;

    expect(clickEvent.details.isButton).toBe(true);
    expect(clickEvent.details.isLink).toBe(false);
    expect(clickEvent.details.tagName ?? null).toBeNull();
    expect(clickEvent.details.areaSource).toBeUndefined();
  });

  it("sanitizes new optional fields and rejects malformed values", () => {
    const events = normalizeRawEvents(
      [
        {
          eventId: "evt-2",
          sessionId: "session-2",
          type: "page.dom_summary",
          timestamp: "2026-02-14T00:00:02.000Z",
          elapsedMs: 2000,
          tabId: 2,
          url: "https://example.com/app",
          pageTitle: "Example App",
          area: "content",
          target: null,
          selector: null,
          label: null,
          details: {
            interactiveCount: 20,
            formCount: 1,
            headingCount: 3,
            buttonCount: 4,
            linkCount: 6,
            domSignature: "abc123",
            changeReason: "invalid_reason",
            areaSource: "not_valid",
          },
        },
        {
          eventId: "evt-3",
          sessionId: "session-2",
          type: "ui.click",
          timestamp: "2026-02-14T00:00:03.000Z",
          elapsedMs: 3000,
          tabId: 2,
          url: "https://example.com/app",
          pageTitle: "Example App",
          area: "content",
          target: "div",
          selector: "div:nth-of-type(1)",
          label: "div",
          details: {
            isButton: "yes",
            isLink: false,
            tagName: 55,
            testId: 99,
            textSnippet: "hello",
            areaSource: "target",
          },
        },
      ],
      { startedAt: "2026-02-14T00:00:00.000Z", sessionId: "session-2", defaultTabId: 2 }
    );

    expect(events).toHaveLength(2);

    const domEvent = events[0];
    expect(domEvent.type).toBe("page.dom_summary");
    if (domEvent.type !== "page.dom_summary") return;
    expect(domEvent.details.changeReason).toBeNull();
    expect(domEvent.details.areaSource).toBeUndefined();

    const clickEvent = events[1];
    expect(clickEvent.type).toBe("ui.click");
    if (clickEvent.type !== "ui.click") return;
    expect(clickEvent.details.isButton).toBe(false);
    expect(clickEvent.details.tagName).toBeNull();
    expect(clickEvent.details.testId).toBeNull();
    expect(clickEvent.details.textSnippet).toBe("hello");
    expect(clickEvent.details.areaSource).toBe("target");
  });

  it("preserves initial_snapshot trigger on page.navigation events", () => {
    const events = normalizeRawEvents(
      [
        {
          eventId: "evt-snap",
          sessionId: "session-snap",
          type: "page.navigation",
          timestamp: "2026-02-14T00:00:00.015Z",
          elapsedMs: 15,
          tabId: 3,
          url: "https://chatgpt.com/c/abc",
          pageTitle: "ChatGPT",
          area: "unknown",
          target: null,
          selector: null,
          label: null,
          details: {
            fromUrl: null,
            toUrl: "https://chatgpt.com/c/abc",
            trigger: "initial_snapshot",
          },
        },
        {
          eventId: "evt-real",
          sessionId: "session-snap",
          type: "page.navigation",
          timestamp: "2026-02-14T00:00:05.000Z",
          elapsedMs: 5000,
          tabId: 3,
          url: "https://example.com/app",
          pageTitle: "App",
          area: "unknown",
          target: null,
          selector: null,
          label: null,
          details: {
            fromUrl: null,
            toUrl: "https://example.com/app",
            trigger: "load",
          },
        },
      ],
      { startedAt: "2026-02-14T00:00:00.000Z", sessionId: "session-snap", defaultTabId: 3 }
    );

    expect(events).toHaveLength(2);

    const snapshot = events[0];
    expect(snapshot.type).toBe("page.navigation");
    if (snapshot.type !== "page.navigation") return;
    expect(snapshot.details.trigger).toBe("initial_snapshot");

    const real = events[1];
    expect(real.type).toBe("page.navigation");
    if (real.type !== "page.navigation") return;
    expect(real.details.trigger).toBe("load");
  });
});

describe("normalizeSemanticActions", () => {
  it("supports additive confidence metadata and context", () => {
    const actions = normalizeSemanticActions([
      {
        actionId: "action-1",
        startMs: 10,
        endMs: 20,
        tabId: 5,
        kind: "switch_tab",
        description: "Switched to tab 5",
        confidence: 0.9,
        confidenceReason: "tab.activated corroborated by visibility",
        url: "https://example.com",
        area: "navigation",
        evidenceEventIds: ["evt-100"],
        context: {
          targetFingerprint: "abc",
          pagePath: "/dashboard",
        },
      },
    ]);

    expect(actions).toHaveLength(1);
    expect(actions[0].kind).toBe("switch_tab");
    expect(actions[0].confidenceReason).toContain("tab.activated");
    expect(actions[0].context?.targetFingerprint).toBe("abc");
    expect(actions[0].context?.pagePath).toBe("/dashboard");
  });
});

describe("normalizeAiWorkflowSteps", () => {
  it("accepts enriched Gemini step metadata and clamps numeric fields", () => {
    const steps = normalizeAiWorkflowSteps([
      {
        kind: "Click",
        title: "Open compose",
        description: "Click \"Compose\" in Gmail.",
        startMs: 1200.9,
        endMs: 950,
        confidence: 1.8,
        pageUrl: "https://mail.google.com/mail/u/0/#inbox",
        intent: "Start writing an email",
        uiAction: "clicked",
        target: "Compose button",
        evidence: "The compose button is highlighted in the left rail.",
      },
      {
        kind: "Type",
        title: "Invalid URL sample",
        description: "Type in subject line.",
        pageUrl: "javascript:alert(1)",
        confidence: "0.42",
      },
      {
        kind: 10,
        title: "bad",
        description: "bad",
      },
    ]);

    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({
      kind: "Click",
      title: "Open compose",
      description: "Click \"Compose\" in Gmail.",
      startMs: 1200,
      endMs: 1200,
      confidence: 1,
      pageUrl: "https://mail.google.com/mail/u/0/#inbox",
      intent: "Start writing an email",
      uiAction: "clicked",
      target: "Compose button",
    });

    expect(steps[1]?.pageUrl).toBeUndefined();
    expect(steps[1]?.confidence).toBeUndefined();
  });
});

describe("process analysis state", () => {
  it("defaults analysis state from video and ai steps when loading old payloads", async () => {
    const processId = `analysis-default-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    await saveProcessResult(processId, {
      sourceTabId: null,
      startedAt: "2026-02-15T00:00:00.000Z",
      completedAt: "2026-02-15T00:00:10.000Z",
      note: "analysis default",
      video: null,
      activities: [],
      trace: null,
      aiSteps: null,
      analysis: createDefaultProcessAnalysisState({
        hasVideo: false,
        hasAiSteps: false,
      }),
    });

    const filePath = path.join(process.cwd(), ".process-store", `${processId}.json`);
    const raw = JSON.parse(await readFile(filePath, "utf8")) as Record<string, unknown>;
    delete raw.analysis;
    raw.video = {
      mimeType: "video/webm",
      fileName: `${processId}.webm`,
      sizeBytes: 100,
    };
    await writeFile(filePath, JSON.stringify(raw), "utf8");

    const hydrated = await getProcessResult(processId);
    expect(hydrated?.analysis.status).toBe("idle");
    expect(hydrated?.analysis.progress).toBe(0);
    await rm(filePath, { force: true });
  });

  it("uses locked updates for ai steps and analysis patches", async () => {
    const processId = `analysis-lock-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    await saveProcessResult(processId, {
      sourceTabId: null,
      startedAt: "2026-02-15T00:00:00.000Z",
      completedAt: "2026-02-15T00:00:10.000Z",
      note: "analysis lock",
      video: {
        mimeType: "video/webm",
        fileName: `${processId}.webm`,
        sizeBytes: 10,
      },
      activities: [],
      trace: null,
      aiSteps: null,
      analysis: createDefaultProcessAnalysisState({
        hasVideo: true,
        hasAiSteps: false,
      }),
    });

    await Promise.all([
      patchProcessAnalysis(processId, {
        status: "processing",
        progress: 45,
        message: "Processing...",
      }),
      patchProcessAiSteps(processId, [
        {
          kind: "Click",
          title: "Open",
          description: "Click open",
          startMs: 0,
          endMs: 1000,
        },
      ]),
    ]);

    const hydrated = await getProcessResult(processId);
    expect(hydrated?.aiSteps?.length).toBe(1);
    expect(hydrated?.analysis.status).toBe("completed");
    expect(hydrated?.analysis.progress).toBe(100);
    await rm(path.join(process.cwd(), ".process-store", `${processId}.json`), { force: true });
  });
});

describe("compact trace persistence", () => {
  it("stores url table + filtered actions and dedupes consecutive click bursts", async () => {
    const processId = `trace-compact-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const startedAt = "2026-02-14T00:00:00.000Z";
    const completedAt = "2026-02-14T00:00:10.000Z";

    await saveProcessResult(processId, {
      sourceTabId: 11,
      startedAt,
      completedAt,
      note: "compact test",
      video: null,
      activities: [],
      trace: {
        version: "2.0",
        sessionId: "session-compact",
        startedAt,
        completedAt,
        rawEvents: normalizeRawEvents(
          [
            {
              type: "page.navigation",
              elapsedMs: 100,
              tabId: 11,
              url: "https://example.com/a",
              details: { toUrl: "https://example.com/a", trigger: "load" },
            },
            {
              type: "page.dom_summary",
              elapsedMs: 120,
              tabId: 11,
              url: "https://example.com/a",
              details: { interactiveCount: 22, domSignature: "sig-a" },
            },
            {
              type: "ui.click",
              elapsedMs: 1000,
              tabId: 11,
              url: "https://example.com/a",
              selector: "button.save",
              details: { button: 0, x: 10, y: 20, textSnippet: "Save", isButton: true },
            },
            {
              type: "ui.click",
              elapsedMs: 1120,
              tabId: 11,
              url: "https://example.com/a",
              selector: "button.save",
              details: { button: 0, x: 11, y: 20, textSnippet: "Save", isButton: true },
            },
            {
              type: "ui.input",
              elapsedMs: 1500,
              tabId: 11,
              url: "https://example.com/a",
              details: { valueLength: 3, sensitive: false },
            },
            {
              type: "ui.keydown",
              elapsedMs: 1700,
              tabId: 11,
              url: "https://example.com/a",
              details: { code: "Enter", ctrlKey: false },
            },
            {
              type: "tab.activated",
              elapsedMs: 2300,
              tabId: 22,
              url: "https://example.com/b",
              details: { previousTabId: 11 },
            },
          ],
          { startedAt, sessionId: "session-compact", defaultTabId: 11 }
        ),
        semanticActions: [],
        stats: {
          tabCount: 2,
          eventCount: 7,
          navigationCount: 1,
          keyboardCount: 1,
          domSummaryCount: 1,
        },
      },
      aiSteps: null,
      analysis: createDefaultProcessAnalysisState({
        hasVideo: false,
        hasAiSteps: false,
        timestamp: completedAt,
      }),
    });

    const filePath = path.join(process.cwd(), ".process-store", `${processId}.json`);
    const persisted = JSON.parse(await readFile(filePath, "utf8")) as {
      trace?: {
        version?: string;
        urlTable?: Record<string, string>;
        actions?: Array<{ type?: string; selector?: string; count?: number }>;
      };
    };

    expect(persisted.trace?.version).toBe("3.0");
    expect(Object.keys(persisted.trace?.urlTable || {})).not.toHaveLength(0);
    const actions = persisted.trace?.actions || [];
    expect(actions.some((action) => action.type === "page.dom_summary")).toBe(false);
    expect(actions.some((action) => action.type === "keyboard.keydown")).toBe(true);
    const saveClick = actions.find((action) => action.type === "ui.click" && action.selector === "button.save");
    expect(saveClick?.count).toBe(2);

    const hydrated = await getProcessResult(processId);
    expect(hydrated?.trace?.rawEvents.some((event) => event.type === "page.dom_summary")).toBe(false);
    expect(hydrated?.trace?.rawEvents.some((event) => event.type === "ui.keydown")).toBe(true);

    await rm(filePath, { force: true });
  });
});

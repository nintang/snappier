import { describe, expect, it } from "vitest";

import { normalizeRawEvents } from "@/lib/process-store";
import { deriveSemanticActions } from "@/lib/trace-semantics";

function makeBaseEvent(overrides: Record<string, unknown>) {
  return {
    eventId: `evt-${Math.random().toString(16).slice(2)}`,
    sessionId: "session-semantics",
    timestamp: "2026-02-14T00:00:00.000Z",
    elapsedMs: 0,
    tabId: 1,
    url: "https://example.com/app",
    pageTitle: "Example",
    area: "content",
    target: null,
    selector: null,
    label: null,
    details: {},
    ...overrides,
  };
}

describe("deriveSemanticActions", () => {
  it("collapses repeated identical dom summaries and adds switch_tab actions", () => {
    const rawSeed = [
      makeBaseEvent({
        eventId: "evt-nav",
        type: "page.navigation",
        elapsedMs: 10,
        details: { fromUrl: null, toUrl: "https://example.com/app", trigger: "load" },
      }),
      makeBaseEvent({
        eventId: "evt-dom-1",
        type: "page.dom_summary",
        elapsedMs: 20,
        details: {
          interactiveCount: 10,
          formCount: 1,
          headingCount: 1,
          buttonCount: 2,
          linkCount: 3,
          domSignature: "sig-a",
          changeReason: "signature_change",
        },
      }),
      makeBaseEvent({
        eventId: "evt-dom-2",
        type: "page.dom_summary",
        elapsedMs: 30,
        details: {
          interactiveCount: 10,
          formCount: 1,
          headingCount: 1,
          buttonCount: 2,
          linkCount: 3,
          domSignature: "sig-a",
          changeReason: "heartbeat",
        },
      }),
      makeBaseEvent({
        eventId: "evt-tab",
        type: "tab.activated",
        elapsedMs: 40,
        tabId: 2,
        area: "navigation",
        details: { previousTabId: 1, windowId: 1, source: "browser_meta", contextConfidence: 0.86 },
      }),
      makeBaseEvent({
        eventId: "evt-vis",
        type: "page.visibility",
        elapsedMs: 50,
        tabId: 2,
        area: "navigation",
        details: { visibility: "visible" },
      }),
    ];

    const rawEvents = normalizeRawEvents(rawSeed, {
      startedAt: "2026-02-14T00:00:00.000Z",
      sessionId: "session-semantics",
      defaultTabId: 1,
    });
    const actions = deriveSemanticActions(rawEvents);

    expect(actions.some((action) => action.kind === "navigate")).toBe(true);
    expect(actions.some((action) => action.kind === "switch_tab")).toBe(true);
    const switchTab = actions.find((action) => action.kind === "switch_tab");
    expect(switchTab?.confidenceReason).toContain("tab.activated");
  });

  it("skips initial_snapshot navigations and does not produce semantic actions", () => {
    const rawEvents = normalizeRawEvents(
      [
        makeBaseEvent({
          eventId: "evt-snapshot",
          type: "page.navigation",
          elapsedMs: 10,
          details: { fromUrl: null, toUrl: "https://chatgpt.com/c/abc", trigger: "initial_snapshot" },
        }),
        makeBaseEvent({
          eventId: "evt-snapshot-2",
          type: "page.navigation",
          elapsedMs: 12,
          url: "https://www.google.com",
          details: { fromUrl: null, toUrl: "https://www.google.com", trigger: "initial_snapshot" },
        }),
        makeBaseEvent({
          eventId: "evt-real-nav",
          type: "page.navigation",
          elapsedMs: 5000,
          details: { fromUrl: null, toUrl: "https://example.com/app", trigger: "load" },
        }),
      ],
      {
        startedAt: "2026-02-14T00:00:00.000Z",
        sessionId: "session-semantics",
        defaultTabId: 1,
      }
    );

    const actions = deriveSemanticActions(rawEvents);
    const navActions = actions.filter((a) => a.kind === "navigate");

    // Only the real navigation should produce a semantic action
    expect(navActions).toHaveLength(1);
    expect(navActions[0].description).toContain("/app");
  });

  it("scores generic div clicks lower and includes explicit reason", () => {
    const rawEvents = normalizeRawEvents(
      [
        makeBaseEvent({
          eventId: "evt-click-generic",
          type: "ui.click",
          elapsedMs: 100,
          target: "div",
          selector: "div:nth-of-type(1)",
          label: null,
          details: {
            button: 0,
            x: 10,
            y: 20,
            role: null,
            isButton: false,
            isLink: false,
            tagName: "div",
          },
        }),
      ],
      {
        startedAt: "2026-02-14T00:00:00.000Z",
        sessionId: "session-semantics",
        defaultTabId: 1,
      }
    );

    const actions = deriveSemanticActions(rawEvents);
    expect(actions).toHaveLength(1);
    expect(actions[0].kind).toBe("unknown");
    expect(actions[0].confidence).toBeLessThan(0.6);
    expect(actions[0].confidenceReason).toContain("generic non-interactive target");
  });

  it("classifies strong button/link signals with higher confidence", () => {
    const rawEvents = normalizeRawEvents(
      [
        makeBaseEvent({
          eventId: "evt-click-button",
          type: "ui.click",
          elapsedMs: 120,
          label: "Save",
          details: {
            button: 0,
            x: 1,
            y: 2,
            role: "button",
            isButton: true,
            isLink: false,
            tagName: "button",
            testId: "save-btn",
            targetFingerprint: "fp-1",
          },
        }),
        makeBaseEvent({
          eventId: "evt-click-link",
          type: "ui.click",
          elapsedMs: 220,
          label: "Open docs",
          details: {
            button: 0,
            x: 3,
            y: 4,
            role: "link",
            isButton: false,
            isLink: true,
            tagName: "a",
            hrefPath: "/docs",
            targetFingerprint: "fp-2",
          },
        }),
      ],
      {
        startedAt: "2026-02-14T00:00:00.000Z",
        sessionId: "session-semantics",
        defaultTabId: 1,
      }
    );

    const actions = deriveSemanticActions(rawEvents);

    const buttonAction = actions.find((action) => action.kind === "click_button");
    const linkAction = actions.find((action) => action.kind === "click_link");

    expect(buttonAction).toBeDefined();
    expect(linkAction).toBeDefined();
    expect(buttonAction?.confidence).toBeGreaterThanOrEqual(0.8);
    expect(linkAction?.confidence).toBeGreaterThanOrEqual(0.8);
  });
});

import { describe, expect, it } from "vitest";

import { normalizeRawEvents, normalizeSemanticActions } from "@/lib/process-store";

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

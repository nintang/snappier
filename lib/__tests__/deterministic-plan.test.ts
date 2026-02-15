import { describe, expect, it } from "vitest";

import { buildDeterministicPlan } from "@/lib/deterministic-plan";
import { normalizeRawEvents } from "@/lib/process-store";

function baseEvent(overrides: Record<string, unknown>) {
  return {
    eventId: `evt-${Math.random().toString(16).slice(2)}`,
    sessionId: "deterministic-test-session",
    timestamp: "2026-02-14T00:00:00.000Z",
    elapsedMs: 0,
    tabId: 1,
    url: "https://example.com",
    pageTitle: "Example",
    area: "content",
    target: null,
    selector: null,
    label: null,
    details: {},
    ...overrides,
  };
}

describe("buildDeterministicPlan", () => {
  it("builds deterministic steps and collapses input bursts", () => {
    const rawEvents = normalizeRawEvents(
      [
        baseEvent({
          eventId: "evt-nav",
          type: "page.navigation",
          elapsedMs: 30,
          details: { toUrl: "https://example.com/start", trigger: "load" },
        }),
        baseEvent({
          eventId: "evt-click",
          type: "ui.click",
          elapsedMs: 100,
          selector: "button.start",
          details: { selectorHint: "[data-testid='start-btn']", isButton: true },
        }),
        baseEvent({
          eventId: "evt-input-a",
          type: "ui.input",
          elapsedMs: 200,
          selector: "input[name='query']",
          details: { value: "h", valueLength: 1, inputType: "insertText" },
        }),
        baseEvent({
          eventId: "evt-input-b",
          type: "ui.input",
          elapsedMs: 300,
          selector: "input[name='query']",
          details: { value: "hello", valueLength: 5, inputType: "insertText" },
        }),
        baseEvent({
          eventId: "evt-submit",
          type: "ui.submit",
          elapsedMs: 500,
          selector: "form#search",
          details: { method: "post" },
        }),
      ],
      {
        startedAt: "2026-02-14T00:00:00.000Z",
        sessionId: "deterministic-test-session",
        defaultTabId: 1,
      }
    );

    const plan = buildDeterministicPlan(rawEvents);
    const fillSteps = plan.steps.filter((step) => step.type === "fill");

    expect(plan.steps.some((step) => step.type === "goto")).toBe(true);
    expect(plan.steps.some((step) => step.type === "click")).toBe(true);
    expect(plan.steps.some((step) => step.type === "submit")).toBe(true);
    expect(fillSteps).toHaveLength(1);
    if (fillSteps[0]?.type !== "fill") return;
    expect(fillSteps[0].value).toBe("hello");
  });

  it("captures multi-tab activation and click-to-new-tab correlation", () => {
    const rawEvents = normalizeRawEvents(
      [
        baseEvent({
          eventId: "evt-click-popup",
          type: "ui.click",
          elapsedMs: 100,
          selector: "a[target='_blank']",
          details: { isLink: true },
        }),
        baseEvent({
          eventId: "evt-tab-switch",
          type: "tab.activated",
          elapsedMs: 300,
          tabId: 2,
          url: "https://example.com/new-tab",
          area: "navigation",
          details: { previousTabId: 1, windowId: 10 },
        }),
      ],
      {
        startedAt: "2026-02-14T00:00:00.000Z",
        sessionId: "deterministic-test-session",
        defaultTabId: 1,
      }
    );

    const plan = buildDeterministicPlan(rawEvents);
    const popupClick = plan.steps.find((step) => step.type === "click");

    expect(plan.steps.some((step) => step.type === "tab.activate" && step.tabId === 2)).toBe(true);
    expect(popupClick && popupClick.type === "click" ? popupClick.opensTabId : null).toBe(2);
  });

  it("skips initial_snapshot navigations and does not generate goto steps for them", () => {
    const rawEvents = normalizeRawEvents(
      [
        // Pre-existing tab snapshots — should be ignored
        baseEvent({
          eventId: "evt-snapshot-1",
          type: "page.navigation",
          elapsedMs: 10,
          tabId: 1,
          url: "https://chatgpt.com/some-conversation",
          details: { toUrl: "https://chatgpt.com/some-conversation", trigger: "initial_snapshot" },
        }),
        baseEvent({
          eventId: "evt-snapshot-2",
          type: "page.navigation",
          elapsedMs: 12,
          tabId: 2,
          url: "https://www.google.com/search?q=hello",
          details: { toUrl: "https://www.google.com/search?q=hello", trigger: "initial_snapshot" },
        }),
        // Real user navigation — should produce a goto step
        baseEvent({
          eventId: "evt-real-nav",
          type: "page.navigation",
          elapsedMs: 5000,
          tabId: 1,
          url: "https://example.com/dashboard",
          details: { toUrl: "https://example.com/dashboard", trigger: "load" },
        }),
        baseEvent({
          eventId: "evt-click",
          type: "ui.click",
          elapsedMs: 6000,
          tabId: 1,
          selector: "button.submit",
          details: { isButton: true },
        }),
      ],
      {
        startedAt: "2026-02-14T00:00:00.000Z",
        sessionId: "deterministic-test-session",
        defaultTabId: 1,
      }
    );

    const plan = buildDeterministicPlan(rawEvents);
    const gotoSteps = plan.steps.filter((step) => step.type === "goto");

    // Only the real navigation should produce a goto — not the two snapshots
    expect(gotoSteps).toHaveLength(1);
    if (gotoSteps[0]?.type !== "goto") return;
    expect(gotoSteps[0].url).toBe("https://example.com/dashboard");

    // Snapshot URLs should NOT appear as goto targets
    const allGotoUrls = gotoSteps.map((s) => (s.type === "goto" ? s.url : ""));
    expect(allGotoUrls).not.toContain("https://chatgpt.com/some-conversation");
    expect(allGotoUrls).not.toContain("https://www.google.com/search?q=hello");
  });

  it("marks plan unavailable when critical selectors are missing", () => {
    const rawEvents = normalizeRawEvents(
      [
        baseEvent({
          eventId: "evt-input-missing-selector",
          type: "ui.input",
          elapsedMs: 120,
          selector: null,
          details: { value: "secret text", valueLength: 11 },
        }),
      ],
      {
        startedAt: "2026-02-14T00:00:00.000Z",
        sessionId: "deterministic-test-session",
        defaultTabId: 1,
      }
    );

    const plan = buildDeterministicPlan(rawEvents);
    expect(plan.unavailableReason).toContain("missing selector");
  });
});

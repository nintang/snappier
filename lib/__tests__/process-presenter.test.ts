import { describe, expect, it } from "vitest";

import {
  buildGeneratedWorkflowSteps,
  buildRecordingTimestamps,
  buildWorkflowSteps,
  collectProcessUrls,
  findActiveTimestampId,
  type WorkflowStep,
} from "@/lib/process-presenter";
import {
  createDefaultProcessAnalysisState,
  type ProcessPayload,
} from "@/lib/process-store";

describe("buildRecordingTimestamps", () => {
  it("builds start/end intervals from ordered steps and keeps last interval non-zero", () => {
    const steps: WorkflowStep[] = [
      {
        id: "a",
        kind: "Navigate",
        description: "Open homepage",
        enabled: true,
        startMs: 0,
        endMs: 0,
        source: "generated",
      },
      {
        id: "b",
        kind: "Click",
        description: "Click sign in",
        enabled: true,
        startMs: 1500,
        endMs: 1600,
        source: "generated",
      },
      {
        id: "c",
        kind: "Type",
        description: "Type email",
        enabled: true,
        startMs: 2500,
        endMs: 2500,
        source: "generated",
      },
    ];

    const timestamps = buildRecordingTimestamps(steps, steps.length);
    expect(timestamps).toHaveLength(3);

    expect(timestamps[0]).toMatchObject({
      id: "a",
      startMs: 0,
      endMs: 1500,
      seconds: 0,
      timeLabel: "0:00",
    });
    expect(timestamps[1]).toMatchObject({
      id: "b",
      startMs: 1500,
      endMs: 2500,
      seconds: 1,
      timeLabel: "0:01",
    });
    expect(timestamps[2]).toMatchObject({
      id: "c",
      startMs: 2500,
      endMs: 2501,
      seconds: 2,
      timeLabel: "0:02",
    });
  });
});

describe("findActiveTimestampId", () => {
  it("selects the active timestamp by interval boundaries", () => {
    const timestamps = [
      { id: "a", seconds: 0, startMs: 0, endMs: 1000, timeLabel: "0:00", label: "A" },
      { id: "b", seconds: 1, startMs: 1000, endMs: 2500, timeLabel: "0:01", label: "B" },
      { id: "c", seconds: 2, startMs: 2500, endMs: 3000, timeLabel: "0:02", label: "C" },
    ];

    expect(findActiveTimestampId(timestamps, -1)).toBeNull();
    expect(findActiveTimestampId(timestamps, 0)).toBe("a");
    expect(findActiveTimestampId(timestamps, 999)).toBe("a");
    expect(findActiveTimestampId(timestamps, 1000)).toBe("b");
    expect(findActiveTimestampId(timestamps, 2499)).toBe("b");
    expect(findActiveTimestampId(timestamps, 2500)).toBe("c");
    expect(findActiveTimestampId(timestamps, 100000)).toBe("c");
  });

  it("prefers the latest timestamp when multiple entries share the same start", () => {
    const timestamps = [
      { id: "a", seconds: 1, startMs: 1000, endMs: 1000, timeLabel: "0:01", label: "A" },
      { id: "b", seconds: 1, startMs: 1000, endMs: 3000, timeLabel: "0:01", label: "B" },
      { id: "c", seconds: 3, startMs: 3000, endMs: 5000, timeLabel: "0:03", label: "C" },
    ];

    expect(findActiveTimestampId(timestamps, 999)).toBeNull();
    expect(findActiveTimestampId(timestamps, 1000)).toBe("b");
    expect(findActiveTimestampId(timestamps, 2500)).toBe("b");
    expect(findActiveTimestampId(timestamps, 3000)).toBe("c");
  });
});

describe("buildGeneratedWorkflowSteps", () => {
  it("maps dweeterministic plan steps into display steps", () => {
    const payload: ProcessPayload = {
      sourceTabId: 1,
      startedAt: "2026-02-14T00:00:00.000Z",
      completedAt: "2026-02-14T00:01:00.000Z",
      note: "test",
      video: null,
      activities: [],
      aiSteps: null,
      analysis: createDefaultProcessAnalysisState({
        hasVideo: false,
        hasAiSteps: false,
      }),
      trace: {
        version: "2.0",
        sessionId: "session-1",
        startedAt: "2026-02-14T00:00:00.000Z",
        completedAt: "2026-02-14T00:01:00.000Z",
        rawEvents: [],
        semanticActions: [],
        stats: {
          tabCount: 1,
          eventCount: 0,
          navigationCount: 0,
          keyboardCount: 0,
          domSummaryCount: 0,
        },
        deterministicPlan: {
          version: "1.0",
          generatedAt: "2026-02-14T00:01:00.000Z",
          tabIds: [1],
          steps: [
            { stepId: "d1", type: "tab.ensure", tabId: 1, initialUrl: "https://example.com" },
            { stepId: "d2", type: "click", tabId: 1, selector: "button.save" },
            { stepId: "d3", type: "press", tabId: 1, key: "Enter", selector: "input[name=\"q\"]" },
          ],
          unavailableReason: null,
        },
      },
    };

    const steps = buildGeneratedWorkflowSteps(payload);
    expect(steps).toHaveLength(3);
    expect(steps[0]).toMatchObject({ id: "d1", kind: "Tab" });
    expect(steps[1]).toMatchObject({ id: "d2", kind: "Click" });
    expect(steps[2]).toMatchObject({ id: "d3", kind: "Press" });
  });

  it("returns empty when deterministic plan is missing", () => {
    const payload: ProcessPayload = {
      sourceTabId: null,
      startedAt: "2026-02-14T00:00:00.000Z",
      completedAt: "2026-02-14T00:00:30.000Z",
      note: "test",
      video: null,
      activities: [],
      aiSteps: null,
      analysis: createDefaultProcessAnalysisState({
        hasVideo: false,
        hasAiSteps: false,
      }),
      trace: null,
    };

    expect(buildGeneratedWorkflowSteps(payload)).toEqual([]);
  });
});

describe("buildWorkflowSteps (ai steps)", () => {
  it("uses ai step timing metadata and includes ai URLs in collection", () => {
    const payload: ProcessPayload = {
      sourceTabId: 1,
      startedAt: "2026-02-14T00:00:00.000Z",
      completedAt: "2026-02-14T00:00:30.000Z",
      note: "ai-summary",
      video: null,
      activities: [],
      aiSteps: [
        {
          kind: "Navigate",
          title: "Open Gmail",
          description: "Navigate to Gmail inbox.",
          startMs: 500,
          endMs: 2500,
          pageUrl: "https://mail.google.com/mail/u/0/#inbox",
        },
        {
          kind: "Click",
          title: "Open Compose",
          description: "Click compose.",
        },
      ],
      analysis: createDefaultProcessAnalysisState({
        hasVideo: false,
        hasAiSteps: true,
      }),
      trace: null,
    };

    const steps = buildWorkflowSteps(payload);
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({ startMs: 500, endMs: 2500 });
    expect(steps[1]).toMatchObject({ startMs: 1000, endMs: 2000 });

    const urls = collectProcessUrls(payload);
    expect(urls).toContain("https://mail.google.com/mail/u/0/#inbox");
  });
});

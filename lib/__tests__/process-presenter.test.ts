import { describe, expect, it } from "vitest";

import {
  buildRecordingTimestamps,
  findActiveTimestampId,
  type WorkflowStep,
} from "@/lib/process-presenter";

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
      },
      {
        id: "b",
        kind: "Click",
        description: "Click sign in",
        enabled: true,
        startMs: 1500,
        endMs: 1600,
      },
      {
        id: "c",
        kind: "Type",
        description: "Type email",
        enabled: true,
        startMs: 2500,
        endMs: 2500,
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

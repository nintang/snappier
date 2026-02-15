import path from "node:path";
import { rm } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import type { DeterministicStep } from "@/lib/deterministic-plan";
import {
  appendRunLog,
  createRun,
  getRun,
  listRuns,
  markRunCompleted,
  markRunStarted,
  markRunStepStatus,
  readWorkflowStorageState,
  saveWorkflowStorageState,
} from "@/lib/run-store";

describe("run-store", () => {
  it("creates, updates, and lists runs with step lifecycle", async () => {
    const steps: DeterministicStep[] = [
      { stepId: "dstep-1", type: "tab.ensure", tabId: 1, initialUrl: "https://example.com" },
      { stepId: "dstep-2", type: "goto", tabId: 1, url: "https://example.com/dashboard" },
    ];

    const run = await createRun({
      processId: "process-test-run-store",
      workflow: "Example workflow",
      source: "example.com",
      engine: "deterministic",
      steps,
    });

    try {
      expect(run.status).toBe("queued");
      expect(run.steps).toHaveLength(2);

      await markRunStarted(run.id, {
        sessionId: "session-abc",
        sessionUrl: "https://browserbase.com/sessions/session-abc",
      });
      await markRunStepStatus(run.id, "dstep-1", "running");
      await markRunStepStatus(run.id, "dstep-1", "succeeded");
      await appendRunLog(run.id, "first step complete");
      await markRunCompleted(run.id, "succeeded");

      const stored = await getRun(run.id);
      expect(stored?.status).toBe("succeeded");
      expect(stored?.sessionId).toBe("session-abc");
      expect(stored?.logs.some((line) => line.includes("first step complete"))).toBe(true);

      const listed = await listRuns(200);
      expect(listed.some((entry) => entry.id === run.id)).toBe(true);
    } finally {
      await rm(path.join(process.cwd(), ".process-store", "runs", `${run.id}.json`), { force: true });
    }
  });

  it("stores and retrieves workflow storage state", async () => {
    const processId = `process-storage-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const payload = {
      cookies: [
        {
          name: "session",
          value: "cookie-value",
          domain: "example.com",
          path: "/",
          expires: -1,
          httpOnly: false,
          secure: true,
          sameSite: "Lax",
        },
      ],
      origins: [],
    };

    await saveWorkflowStorageState(processId, payload);
    const readBack = await readWorkflowStorageState(processId);
    expect(readBack).toEqual(payload);

    await rm(path.join(process.cwd(), ".process-store", "storage-state", `${processId}.json`), {
      force: true,
    });
  });
});

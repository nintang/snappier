import path from "node:path";
import { rm } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import {
  appendRunLog,
  createRun,
  getRun,
  listRuns,
  markRunCompleted,
  markRunStarted,
  markRunStepStatus,
} from "@/lib/run-store";

describe("run-store", () => {
  it("creates, updates, and lists runs", async () => {
    const run = await createRun({
      processId: "process-test-run-store",
      workflow: "Example workflow",
      source: "example.com",
    });

    try {
      expect(run.status).toBe("queued");
      expect(run.engine).toBe("composio");

      await markRunStarted(run.id, {});
      await appendRunLog(run.id, "workflow started");
      await markRunCompleted(run.id, "succeeded");

      const stored = await getRun(run.id);
      expect(stored?.status).toBe("succeeded");
      expect(stored?.engine).toBe("composio");
      expect(stored?.logs.some((line) => line.includes("workflow started"))).toBe(true);

      const listed = await listRuns(200);
      expect(listed.some((entry) => entry.id === run.id)).toBe(true);
    } finally {
      await rm(path.join(process.cwd(), ".process-store", "runs", `${run.id}.json`), { force: true });
    }
  });
});

import { randomUUID } from "node:crypto";
import { storage } from "@/lib/storage-backend";

export type RunEngine = "composio" | "deterministic" | "semantic";
export type RunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type RunStepStatus = "pending" | "running" | "succeeded" | "failed" | "skipped";

export type RunStep = {
  stepId: string;
  type: string;
  label: string;
  status: RunStepStatus;
  startedAt: string | null;
  completedAt: string | null;
  selector: string | null;
  tabId: number | null;
  error: string | null;
};

export type RunRecord = {
  id: string;
  processId: string;
  workflow: string;
  source: string;
  engine: RunEngine;
  status: RunStatus;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  sessionId: string | null;
  sessionUrl: string | null;
  errorSummary: string | null;
  steps: RunStep[];
  logs: string[];
};

const MAX_LOG_LINES = 500;

function normalizeText(value: unknown, fallback = "", maxLength = 600) {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLength);
}

function normalizeIso(value: unknown): string | null {
  const text = normalizeText(value, "");
  if (!text) return null;
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

function normalizeRunStepStatus(value: unknown): RunStepStatus {
  const raw = normalizeText(value, "").toLowerCase();
  if (
    raw === "pending" ||
    raw === "running" ||
    raw === "succeeded" ||
    raw === "failed" ||
    raw === "skipped"
  ) {
    return raw;
  }
  return "pending";
}

function normalizeRunStatus(value: unknown): RunStatus {
  const raw = normalizeText(value, "").toLowerCase();
  if (
    raw === "queued" ||
    raw === "running" ||
    raw === "succeeded" ||
    raw === "failed" ||
    raw === "cancelled"
  ) {
    return raw;
  }
  return "queued";
}

function normalizeStep(entry: unknown, index: number): RunStep {
  const record = typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>) : {};
  return {
    stepId: normalizeText(record.stepId, `step-${index + 1}`, 160),
    type: normalizeText(record.type, "unknown", 120),
    label: normalizeText(record.label, "Step", 260),
    status: normalizeRunStepStatus(record.status),
    startedAt: normalizeIso(record.startedAt),
    completedAt: normalizeIso(record.completedAt),
    selector: normalizeText(record.selector, "", 500) || null,
    tabId:
      typeof record.tabId === "number" && Number.isFinite(record.tabId)
        ? Math.trunc(record.tabId)
        : null,
    error: normalizeText(record.error, "", 1000) || null,
  };
}

function normalizeRunRecord(input: unknown): RunRecord | null {
  if (typeof input !== "object" || input === null) return null;
  const record = input as Record<string, unknown>;

  const createdAt = normalizeIso(record.createdAt) || new Date().toISOString();
  const startedAt = normalizeIso(record.startedAt);
  const completedAt = normalizeIso(record.completedAt);
  const durationMs =
    typeof record.durationMs === "number" && Number.isFinite(record.durationMs)
      ? Math.max(0, Math.trunc(record.durationMs))
      : null;

  return {
    id: normalizeText(record.id, "", 120),
    processId: normalizeText(record.processId, "", 120),
    workflow: normalizeText(record.workflow, "Recorded workflow", 240),
    source: normalizeText(record.source, "browser", 160),
    engine: ((): RunEngine => {
      const raw = normalizeText(record.engine, "").toLowerCase();
      if (raw === "semantic") return "semantic";
      if (raw === "deterministic") return "deterministic";
      return "composio";
    })(),
    status: normalizeRunStatus(record.status),
    createdAt,
    startedAt,
    completedAt,
    durationMs,
    sessionId: normalizeText(record.sessionId, "", 180) || null,
    sessionUrl: normalizeText(record.sessionUrl, "", 2000) || null,
    errorSummary: normalizeText(record.errorSummary, "", 1000) || null,
    steps: Array.isArray(record.steps)
      ? record.steps.map((step, index) => normalizeStep(step, index))
      : [],
    logs: Array.isArray(record.logs)
      ? record.logs.map((line) => normalizeText(line, "", 1000)).filter(Boolean).slice(-MAX_LOG_LINES)
      : [],
  };
}

function getRunKey(id: string): string {
  return `runs/${id}.json`;
}

function isTerminalStatus(status: RunStatus) {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

async function seedDemoRunsIfEmpty(): Promise<void> {
  if (process.env.NODE_ENV === "production") return;
  if (process.env.SEED_DEMO_RUNS === "0") return;

  const existing = await storage.list("runs/");
  if (existing.some((key) => key.endsWith(".json"))) return;

  const now = Date.now();
  const iso = (msOffset: number) => new Date(now + msOffset).toISOString();

  const demoRuns: RunRecord[] = [
    {
      id: randomUUID(),
      processId: "demo-checkout-flow",
      workflow: "Buy TreeHacks merch (demo)",
      source: "browser",
      engine: "composio",
      status: "succeeded",
      createdAt: iso(-1000 * 60 * 45),
      startedAt: iso(-1000 * 60 * 44),
      completedAt: iso(-1000 * 60 * 43),
      durationMs: 62_000,
      sessionId: "demo-session-001",
      sessionUrl: "https://example.com/sessions/demo-session-001",
      errorSummary: null,
      steps: [
        {
          stepId: "open-site",
          type: "navigation",
          label: "Open store homepage",
          status: "succeeded",
          startedAt: iso(-1000 * 60 * 44),
          completedAt: iso(-1000 * 60 * 44 + 8000),
          selector: null,
          tabId: 1,
          error: null,
        },
        {
          stepId: "search",
          type: "action",
          label: "Search for 'TreeHacks hoodie'",
          status: "succeeded",
          startedAt: iso(-1000 * 60 * 44 + 9000),
          completedAt: iso(-1000 * 60 * 44 + 17000),
          selector: "input[name='q']",
          tabId: 1,
          error: null,
        },
        {
          stepId: "add-to-cart",
          type: "action",
          label: "Add hoodie to cart",
          status: "succeeded",
          startedAt: iso(-1000 * 60 * 44 + 18000),
          completedAt: iso(-1000 * 60 * 44 + 32000),
          selector: "[data-testid='add-to-cart']",
          tabId: 1,
          error: null,
        },
        {
          stepId: "checkout",
          type: "action",
          label: "Complete checkout",
          status: "succeeded",
          startedAt: iso(-1000 * 60 * 44 + 33000),
          completedAt: iso(-1000 * 60 * 43),
          selector: "[data-testid='checkout']",
          tabId: 1,
          error: null,
        },
      ],
      logs: [
        `[${iso(-1000 * 60 * 44)}] Demo run started.`,
        `[${iso(-1000 * 60 * 43)}] Payment confirmed.`,
        `[${iso(-1000 * 60 * 43)}] Demo run succeeded.`,
      ],
    },
    {
      id: randomUUID(),
      processId: "demo-gmail-triage",
      workflow: "Triage inbox (demo)",
      source: "browser",
      engine: "deterministic",
      status: "failed",
      createdAt: iso(-1000 * 60 * 18),
      startedAt: iso(-1000 * 60 * 17),
      completedAt: iso(-1000 * 60 * 16),
      durationMs: 58_000,
      sessionId: "demo-session-002",
      sessionUrl: "https://example.com/sessions/demo-session-002",
      errorSummary: "Login blocked by 2FA prompt",
      steps: [
        {
          stepId: "open-gmail",
          type: "navigation",
          label: "Open Gmail",
          status: "succeeded",
          startedAt: iso(-1000 * 60 * 17),
          completedAt: iso(-1000 * 60 * 17 + 9000),
          selector: null,
          tabId: 1,
          error: null,
        },
        {
          stepId: "sign-in",
          type: "action",
          label: "Sign in",
          status: "failed",
          startedAt: iso(-1000 * 60 * 17 + 10_000),
          completedAt: iso(-1000 * 60 * 16),
          selector: "input[type='email']",
          tabId: 1,
          error: "2FA challenge required; automation cannot proceed.",
        },
        {
          stepId: "label",
          type: "action",
          label: "Apply 'Needs reply' label",
          status: "skipped",
          startedAt: null,
          completedAt: iso(-1000 * 60 * 16),
          selector: null,
          tabId: 1,
          error: null,
        },
      ],
      logs: [
        `[${iso(-1000 * 60 * 17)}] Demo run started.`,
        `[${iso(-1000 * 60 * 16)}] Error: Login blocked by 2FA prompt`,
      ],
    },
    {
      id: randomUUID(),
      processId: "demo-calendar-booking",
      workflow: "Book a coffee chat (demo)",
      source: "browser",
      engine: "semantic",
      status: "running",
      createdAt: iso(-1000 * 60 * 3),
      startedAt: iso(-1000 * 60 * 2),
      completedAt: null,
      durationMs: null,
      sessionId: "demo-session-003",
      sessionUrl: "https://example.com/sessions/demo-session-003",
      errorSummary: null,
      steps: [
        {
          stepId: "open-calendar",
          type: "navigation",
          label: "Open calendar link",
          status: "succeeded",
          startedAt: iso(-1000 * 60 * 2),
          completedAt: iso(-1000 * 60 * 2 + 6000),
          selector: null,
          tabId: 1,
          error: null,
        },
        {
          stepId: "pick-time",
          type: "action",
          label: "Pick next available 30 min slot",
          status: "running",
          startedAt: iso(-1000 * 60 * 2 + 7000),
          completedAt: null,
          selector: "[data-testid='timeslot']",
          tabId: 1,
          error: null,
        },
        {
          stepId: "confirm",
          type: "action",
          label: "Confirm booking",
          status: "pending",
          startedAt: null,
          completedAt: null,
          selector: "[data-testid='confirm']",
          tabId: 1,
          error: null,
        },
      ],
      logs: [
        `[${iso(-1000 * 60 * 2)}] Demo run started.`,
        `[${iso(-1000 * 60)}] Waiting for available slots to load...`,
      ],
    },
  ];

  await Promise.all(
    demoRuns.map((run) => storage.putText(getRunKey(run.id), JSON.stringify(run))),
  );
}

export async function createRun(input: {
  processId: string;
  workflow: string;
  source: string;
  engine?: RunEngine;
}): Promise<RunRecord> {
  const now = new Date().toISOString();
  const run: RunRecord = {
    id: randomUUID(),
    processId: normalizeText(input.processId, "", 120),
    workflow: normalizeText(input.workflow, "Recorded workflow", 240),
    source: normalizeText(input.source, "browser", 160),
    engine: input.engine ?? "composio",
    status: "queued",
    createdAt: now,
    startedAt: null,
    completedAt: null,
    durationMs: null,
    sessionId: null,
    sessionUrl: null,
    errorSummary: null,
    steps: [],
    logs: [],
  };

  await storage.putText(getRunKey(run.id), JSON.stringify(run));
  return run;
}

export async function getRun(id: string): Promise<RunRecord | null> {
  try {
    const safeId = id.split("/").pop() || id;
    const content = await storage.getText(getRunKey(safeId));
    if (!content) return null;
    return normalizeRunRecord(JSON.parse(content));
  } catch {
    return null;
  }
}

export async function saveRun(record: RunRecord): Promise<void> {
  const safeId = record.id.split("/").pop() || record.id;
  await storage.putText(getRunKey(safeId), JSON.stringify(record));
}

// In-memory per-run lock to prevent concurrent read-modify-write races
const runLocks = new Map<string, Promise<unknown>>();

export async function updateRun(
  id: string,
  updater: (current: RunRecord) => RunRecord
): Promise<RunRecord | null> {
  // Chain this update after any pending update for the same run
  const previous = runLocks.get(id) ?? Promise.resolve();
  const current = previous.then(async () => {
    const record = await getRun(id);
    if (!record) return null;
    const next = updater(record);
    await saveRun(next);
    return next;
  });
  // Swallow rejections in the chain so future updates aren't blocked
  runLocks.set(id, current.catch(() => {}));
  return current;
}

export async function listRuns(limit = 100): Promise<RunRecord[]> {
  const normalizedLimit = Number.isFinite(limit) ? Math.min(500, Math.max(1, Math.trunc(limit))) : 100;

  let keys = await storage.list("runs/");
  if (!keys.some((key) => key.endsWith(".json"))) {
    await seedDemoRunsIfEmpty();
    keys = await storage.list("runs/");
  }
  const ids = keys
    .filter((key) => key.endsWith(".json"))
    .map((key) => key.slice("runs/".length, -".json".length))
    .filter(Boolean);

  const runs = await Promise.all(ids.map((id) => getRun(id)));
  return runs
    .filter((run): run is RunRecord => Boolean(run))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, normalizedLimit);
}

export async function appendRunLog(id: string, message: string): Promise<RunRecord | null> {
  const trimmed = normalizeText(message, "", 1000);
  if (!trimmed) return getRun(id);
  return updateRun(id, (run) => ({
    ...run,
    logs: [...run.logs, `[${new Date().toISOString()}] ${trimmed}`].slice(-MAX_LOG_LINES),
  }));
}

export async function markRunStarted(
  id: string,
  session: { sessionId?: string | null; sessionUrl?: string | null }
): Promise<RunRecord | null> {
  const startedAt = new Date().toISOString();
  return updateRun(id, (run) => ({
    ...run,
    status: "running",
    startedAt: run.startedAt || startedAt,
    sessionId: normalizeText(session.sessionId, "", 180) || run.sessionId,
    sessionUrl: normalizeText(session.sessionUrl, "", 2000) || run.sessionUrl,
  }));
}

export async function markRunStepStatus(
  id: string,
  stepId: string,
  status: RunStepStatus,
  options?: { error?: string | null }
): Promise<RunRecord | null> {
  const now = new Date().toISOString();
  return updateRun(id, (run) => ({
    ...run,
    steps: run.steps.map((step) => {
      if (step.stepId !== stepId) return step;
      return {
        ...step,
        status,
        startedAt: step.startedAt || (status === "running" ? now : step.startedAt),
        completedAt: status === "running" ? null : now,
        error: status === "failed" ? normalizeText(options?.error, "", 1000) || "Step failed" : null,
      };
    }),
  }));
}

export async function markRemainingStepsSkipped(
  id: string,
  afterStepId: string
): Promise<RunRecord | null> {
  let hasPastFailedStep = false;
  const now = new Date().toISOString();
  return updateRun(id, (run) => ({
    ...run,
    steps: run.steps.map((step) => {
      if (hasPastFailedStep && step.status === "pending") {
        return {
          ...step,
          status: "skipped",
          completedAt: now,
        };
      }
      if (step.stepId === afterStepId) {
        hasPastFailedStep = true;
      }
      return step;
    }),
  }));
}

export async function markRunCompleted(
  id: string,
  status: Extract<RunStatus, "succeeded" | "failed" | "cancelled">,
  options?: { errorSummary?: string | null }
): Promise<RunRecord | null> {
  const completedAt = new Date().toISOString();
  return updateRun(id, (run) => {
    const startedAt = run.startedAt || run.createdAt;
    const durationMs = Math.max(0, Date.parse(completedAt) - Date.parse(startedAt));

    return {
      ...run,
      status,
      startedAt,
      completedAt,
      durationMs,
      errorSummary:
        status === "failed"
          ? normalizeText(options?.errorSummary, "", 1000) || run.errorSummary || "Run failed"
          : status === "cancelled"
            ? normalizeText(options?.errorSummary, "", 1000) || "Run cancelled"
            : null,
      steps: run.steps.map((step) => {
        if (step.status === "pending") {
          return {
            ...step,
            status: "skipped" as const,
            completedAt: step.completedAt || completedAt,
          };
        }
        if (step.status === "running") {
          return {
            ...step,
            status: status === "succeeded" ? "succeeded" : "failed",
            completedAt: completedAt,
            error:
              status === "failed"
                ? normalizeText(options?.errorSummary, "", 1000) || step.error || "Run failed"
                : null,
          };
        }
        return step;
      }),
    };
  });
}

export async function setRunSession(
  id: string,
  session: { sessionId?: string | null; sessionUrl?: string | null }
): Promise<RunRecord | null> {
  return updateRun(id, (run) => ({
    ...run,
    sessionId: normalizeText(session.sessionId, "", 180) || run.sessionId,
    sessionUrl: normalizeText(session.sessionUrl, "", 2000) || run.sessionUrl,
  }));
}

export function isRunTerminal(status: RunStatus): boolean {
  return isTerminalStatus(status);
}

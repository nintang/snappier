import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { DeterministicStep } from "@/lib/deterministic-plan";

export type RunEngine = "deterministic" | "semantic";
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

const STORE_DIR = path.join(process.cwd(), ".process-store");
const RUN_DIR = path.join(STORE_DIR, "runs");
const STORAGE_STATE_DIR = path.join(STORE_DIR, "storage-state");
const RUN_FILE_SUFFIX = ".json";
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
    engine: normalizeText(record.engine, "").toLowerCase() === "semantic" ? "semantic" : "deterministic",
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

function getRunFilePath(id: string) {
  return path.join(RUN_DIR, `${id}${RUN_FILE_SUFFIX}`);
}

function isTerminalStatus(status: RunStatus) {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

async function ensureRunDir() {
  await mkdir(RUN_DIR, { recursive: true });
}

async function ensureStorageStateDir() {
  await mkdir(STORAGE_STATE_DIR, { recursive: true });
}

function formatStepLabel(step: DeterministicStep, index: number): string {
  if (step.type === "goto") return `Navigate to ${step.url}`;
  if (step.type === "click") return `Click ${step.selector}`;
  if (step.type === "fill") return `Fill ${step.selector}`;
  if (step.type === "press") return `Press ${step.key}`;
  if (step.type === "submit") return `Submit ${step.selector || "form"}`;
  if (step.type === "tab.ensure") return `Ensure tab ${step.tabId}`;
  if (step.type === "tab.activate") return `Activate tab ${step.tabId}`;
  return `Step ${index + 1}`;
}

function deterministicStepsToRunSteps(steps: DeterministicStep[]): RunStep[] {
  return steps.map((step, index) => ({
    stepId: step.stepId || `step-${index + 1}`,
    type: step.type,
    label: formatStepLabel(step, index),
    status: "pending",
    startedAt: null,
    completedAt: null,
    selector:
      step.type === "click" || step.type === "fill" || step.type === "submit" || step.type === "press"
        ? step.selector || null
        : null,
    tabId: typeof step.tabId === "number" ? Math.trunc(step.tabId) : null,
    error: null,
  }));
}

export async function createRun(input: {
  processId: string;
  workflow: string;
  source: string;
  engine: RunEngine;
  steps?: DeterministicStep[];
}): Promise<RunRecord> {
  await ensureRunDir();

  const now = new Date().toISOString();
  const run: RunRecord = {
    id: randomUUID(),
    processId: normalizeText(input.processId, "", 120),
    workflow: normalizeText(input.workflow, "Recorded workflow", 240),
    source: normalizeText(input.source, "browser", 160),
    engine: input.engine,
    status: "queued",
    createdAt: now,
    startedAt: null,
    completedAt: null,
    durationMs: null,
    sessionId: null,
    sessionUrl: null,
    errorSummary: null,
    steps: input.steps ? deterministicStepsToRunSteps(input.steps) : [],
    logs: [],
  };

  await writeFile(getRunFilePath(run.id), JSON.stringify(run), "utf8");
  return run;
}

export async function getRun(id: string): Promise<RunRecord | null> {
  const filePath = getRunFilePath(path.basename(id));
  try {
    const content = await readFile(filePath, "utf8");
    return normalizeRunRecord(JSON.parse(content));
  } catch {
    return null;
  }
}

export async function saveRun(record: RunRecord): Promise<void> {
  await ensureRunDir();
  await writeFile(getRunFilePath(path.basename(record.id)), JSON.stringify(record), "utf8");
}

export async function updateRun(
  id: string,
  updater: (current: RunRecord) => RunRecord
): Promise<RunRecord | null> {
  const current = await getRun(id);
  if (!current) return null;
  const next = updater(current);
  await saveRun(next);
  return next;
}

export async function listRuns(limit = 100): Promise<RunRecord[]> {
  const normalizedLimit = Number.isFinite(limit) ? Math.min(500, Math.max(1, Math.trunc(limit))) : 100;
  let entries: Awaited<ReturnType<typeof readdir>>;
  try {
    entries = await readdir(RUN_DIR, { withFileTypes: true });
  } catch {
    return [];
  }

  const ids = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(RUN_FILE_SUFFIX))
    .map((entry) => entry.name.slice(0, -RUN_FILE_SUFFIX.length));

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
            status: status === "succeeded" ? "skipped" : "skipped",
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

export async function readWorkflowStorageState(processId: string): Promise<unknown | null> {
  const safeId = path.basename(normalizeText(processId, "", 120));
  if (!safeId) return null;
  const filePath = path.join(STORAGE_STATE_DIR, `${safeId}.json`);
  try {
    const content = await readFile(filePath, "utf8");
    return JSON.parse(content);
  } catch {
    return null;
  }
}

export async function saveWorkflowStorageState(processId: string, state: unknown): Promise<boolean> {
  const safeId = path.basename(normalizeText(processId, "", 120));
  if (!safeId) return false;
  await ensureStorageStateDir();
  const filePath = path.join(STORAGE_STATE_DIR, `${safeId}.json`);
  await writeFile(filePath, JSON.stringify(state), "utf8");
  return true;
}

export function isRunTerminal(status: RunStatus): boolean {
  return isTerminalStatus(status);
}

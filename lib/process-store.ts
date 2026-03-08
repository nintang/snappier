import { randomUUID } from "node:crypto";

import {
  buildDeterministicPlan,
  normalizeDeterministicPlan,
  type DeterministicPlan,
} from "@/lib/deterministic-plan";
import { storage } from "@/lib/storage-backend";
import { deriveSemanticActions } from "@/lib/trace-semantics";

// Re-export all types and utilities from process-types.ts for backward compatibility
export type {
  TracePrimitive,
  TraceArea,
  KeyClass,
  EventAreaSource,
  TraceEventType,
  TraceEventBase,
  UiClickEvent,
  UiKeyEvent,
  UiInputEvent,
  UiChangeEvent,
  UiSubmitEvent,
  PageNavigationEvent,
  PageVisibilityEvent,
  PageDomSummaryEvent,
  TabActivatedEvent,
  TabUpdatedEvent,
  UnknownTraceEvent,
  TraceEvent,
  SemanticActionKind,
  SemanticAction,
  SessionTraceStats,
  SessionTraceV2,
  ProcessActivity,
  AiWorkflowStep,
  ProcessAnalysisStatus,
  ProcessAnalysisState,
  ProcessPayload,
  ProcessVideo,
  ProcessVideoInput,
  ProcessAnalysisPatch,
  Transcript,
  TranscriptSegment,
} from "@/lib/process-types";
export { isRunningAnalysisStatus } from "@/lib/process-types";

// Import types for internal use
import type {
  TracePrimitive,
  TraceArea,
  KeyClass,
  EventAreaSource,
  TraceEventType,
  TraceEvent,
  PageNavigationEvent,
  SessionTraceV2,
  SessionTraceStats,
  SemanticAction,
  SemanticActionKind,
  ProcessActivity,
  AiWorkflowStep,
  ProcessAnalysisStatus,
  ProcessAnalysisState,
  ProcessPayload,
  ProcessVideo,
  ProcessVideoInput,
  ProcessAnalysisPatch,
  Transcript,
} from "@/lib/process-types";
import { isRunningAnalysisStatus } from "@/lib/process-types";

type CompactActionType = "page.navigation" | "tab.activated" | "ui.click" | `keyboard.${string}`;

type CompactTraceAction = {
  t: number;
  type: CompactActionType;
  tabId: number;
  urlRef: string | null;
  trigger?: PageNavigationEvent["details"]["trigger"];
  selector?: string;
  button?: number;
  x?: number;
  y?: number;
  textSnippet?: string;
  count?: number;
  key?: string;
  code?: string;
  keyClass?: KeyClass;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
};

type SessionTraceV3 = {
  version: "3.0";
  sessionId: string;
  startedAt: string;
  completedAt: string;
  urlTable: Record<string, string>;
  actions: CompactTraceAction[];
  deterministicPlan?: DeterministicPlan | null;
  stats?: {
    inputEventCount: number;
    keptEventCount: number;
    storedActionCount: number;
    dedupedClickCount: number;
  };
  videoOffsetMs?: number;
};

type PersistedProcessPayload = Omit<ProcessPayload, "trace"> & {
  trace: SessionTraceV3 | null;
};

const MAX_ACTIVITY_COUNT = 5000;
const MAX_RAW_EVENTS = 15000;
const MAX_SEMANTIC_ACTIONS = 2000;
const MAX_TEXT_LENGTH = 240;
const MAX_INPUT_VALUE_LENGTH = 4000;
const MAX_DETAILS_PER_ACTIVITY = 20;
const CLICK_DEDUPE_WINDOW_MS = 250;
const ANALYSIS_STATUSES: ProcessAnalysisStatus[] = [
  "idle",
  "queued",
  "uploading",
  "processing",
  "generating",
  "completed",
  "failed",
  "not_available",
];

const processLocks = new Map<string, Promise<unknown>>();

function normalizeOwnerScope(ownerId?: string | null): string | null {
  if (typeof ownerId !== "string") return null;
  const trimmed = ownerId.trim();
  if (!trimmed) return null;
  const safe = trimmed.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 160);
  return safe || null;
}

function getProcessPrefix(ownerId?: string | null): string {
  const ownerScope = normalizeOwnerScope(ownerId);
  return ownerScope ? `processes/${ownerScope}/` : "processes/";
}

function getProcessKey(id: string, ownerId?: string | null): string {
  return `${getProcessPrefix(ownerId)}${id}.json`;
}

function getVideoPrefix(ownerId?: string | null): string {
  const ownerScope = normalizeOwnerScope(ownerId);
  return ownerScope ? `videos/${ownerScope}/` : "videos/";
}

function getVideoKey(fileName: string, ownerId?: string | null): string {
  return `${getVideoPrefix(ownerId)}${fileName}`;
}

function extensionFromMimeType(mimeType: string) {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes("mp4")) return "mp4";
  if (normalized.includes("ogg")) return "ogv";
  return "webm";
}

function getVideoFileName(id: string, mimeType: string) {
  const extension = extensionFromMimeType(mimeType);
  return `${id}.${extension}`;
}

async function writeProcessVideoFile(
  id: string,
  video: ProcessVideoInput,
  ownerId?: string | null
): Promise<ProcessVideo> {
  const mimeType = normalizeText(video.mimeType, "video/webm", 120);
  const bytes = Buffer.from(video.bytes);
  const fileName = getVideoFileName(id, mimeType);
  await storage.putBinary(getVideoKey(fileName, ownerId), bytes);
  return {
    mimeType,
    fileName,
    sizeBytes: bytes.byteLength,
  };
}

async function deleteVideoFile(fileName: string, ownerId?: string | null) {
  const safeFileName = fileName.split("/").pop() || "";
  if (!safeFileName) return;
  await storage.delete(getVideoKey(safeFileName, ownerId));
  // Best-effort cleanup for legacy unscoped blobs.
  if (ownerId) {
    await storage.delete(getVideoKey(safeFileName, null));
  }
}

export async function saveProcessResult(id: string, payload: ProcessPayload, ownerId?: string | null) {
  const hasAiSteps = Boolean(payload.aiSteps && payload.aiSteps.length > 0);
  const persistedPayload: PersistedProcessPayload = {
    ...payload,
    trace: payload.trace ? compactTraceForStorage(payload.trace) : null,
    analysis: normalizeProcessAnalysisState(payload.analysis, {
      hasVideo: Boolean(payload.video),
      hasAiSteps,
      fallbackTimestamp: payload.completedAt,
    }),
  };
  await storage.putText(getProcessKey(id, ownerId), JSON.stringify(persistedPayload));
}

export async function updateProcessResult(
  id: string,
  updater: (current: ProcessPayload) => ProcessPayload | Promise<ProcessPayload>,
  ownerId?: string | null
) {
  const lockKey = `${normalizeOwnerScope(ownerId) ?? "global"}:${id}`;
  const previous = processLocks.get(lockKey) ?? Promise.resolve();
  const current = previous.then(async () => {
    const record = await getProcessResult(id, ownerId);
    if (!record) return null;
    const next = await updater(record);
    await saveProcessResult(id, next, ownerId);
    return next;
  });
  processLocks.set(lockKey, current.catch(() => {}));
  return current;
}

function mergeProcessAnalysisState(
  current: ProcessAnalysisState,
  patch: ProcessAnalysisPatch,
  options: { hasVideo: boolean; hasAiSteps: boolean }
) {
  const now = nowIsoTimestamp();
  const status = patch.status ?? current.status;
  let nextStartedAt =
    patch.startedAt === undefined ? current.startedAt : normalizeOptionalIsoTimestamp(patch.startedAt);
  let nextCompletedAt =
    patch.completedAt === undefined ? current.completedAt : normalizeOptionalIsoTimestamp(patch.completedAt);

  if ((isRunningAnalysisStatus(status) || status === "completed" || status === "failed") && !nextStartedAt) {
    nextStartedAt = now;
  }
  if (isRunningAnalysisStatus(status)) {
    nextCompletedAt = null;
  } else if ((status === "completed" || status === "failed") && !nextCompletedAt) {
    nextCompletedAt = now;
  }

  const merged = {
    ...current,
    status,
    progress: patch.progress === undefined ? current.progress : clampAnalysisProgress(patch.progress, current.progress),
    message: patch.message === undefined ? current.message : normalizeNullableText(patch.message, 500),
    error: patch.error === undefined ? current.error : normalizeNullableText(patch.error, 1000),
    model: patch.model === undefined ? current.model : normalizeNullableText(patch.model, 180),
    startedAt: nextStartedAt,
    completedAt: nextCompletedAt,
    updatedAt: normalizeOptionalIsoTimestamp(patch.updatedAt) || now,
    attempt:
      patch.attempt === undefined
        ? current.attempt
        : Math.max(0, normalizeInteger(patch.attempt, current.attempt)),
  } satisfies ProcessAnalysisState;

  return normalizeProcessAnalysisState(merged, {
    hasVideo: options.hasVideo,
    hasAiSteps: options.hasAiSteps,
    fallbackTimestamp: merged.updatedAt,
  });
}

export async function patchProcessAnalysis(
  id: string,
  patch: ProcessAnalysisPatch,
  ownerId?: string | null
) {
  return updateProcessResult(id, (current) => {
    const hasAiSteps = Boolean(current.aiSteps && current.aiSteps.length > 0);
    return {
      ...current,
      analysis: mergeProcessAnalysisState(current.analysis, patch, {
        hasVideo: Boolean(current.video),
        hasAiSteps,
      }),
    };
  }, ownerId);
}

export async function patchProcessAiSteps(
  id: string,
  aiSteps: AiWorkflowStep[],
  options?: { analysis?: ProcessAnalysisPatch; transcript?: Transcript | null },
  ownerId?: string | null
) {
  return updateProcessResult(id, (current) => {
    let next: ProcessPayload = {
      ...current,
      aiSteps,
    };
    if (options?.transcript) {
      next = { ...next, transcript: options.transcript };
    }
    if (!options?.analysis) return next;
    return {
      ...next,
      analysis: mergeProcessAnalysisState(current.analysis, options.analysis, {
        hasVideo: Boolean(current.video),
        hasAiSteps: aiSteps.length > 0,
      }),
    };
  }, ownerId);
}

export async function patchProcessTranscript(id: string, transcript: Transcript, ownerId?: string | null) {
  try {
    const content = await storage.getText(getProcessKey(id, ownerId));
    if (!content) return;
    const parsed = JSON.parse(content) as Record<string, unknown>;
    parsed.transcript = transcript;
    await storage.putText(getProcessKey(id, ownerId), JSON.stringify(parsed));
  } catch {
    // best effort — process may have been deleted
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeText(value: unknown, fallback = "", maxLength = MAX_TEXT_LENGTH) {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLength);
}

function normalizeNullableText(value: unknown, maxLength = MAX_TEXT_LENGTH) {
  const text = normalizeText(value, "", maxLength);
  return text ? text : null;
}

function normalizeFiniteNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeInteger(value: unknown, fallback = 0) {
  const n = normalizeFiniteNumber(value);
  return n === null ? fallback : Math.trunc(n);
}

function normalizeIsoTimestamp(value: unknown, fallback: string) {
  const text = normalizeText(value, "");
  if (!text) return fallback;
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) return fallback;
  return new Date(parsed).toISOString();
}

function normalizeOptionalIsoTimestamp(value: unknown) {
  const text = normalizeText(value, "");
  if (!text) return null;
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

function clampAnalysisProgress(value: unknown, fallback = 0) {
  const n = normalizeFiniteNumber(value);
  if (n === null) return Math.max(0, Math.min(100, Math.trunc(fallback)));
  return Math.max(0, Math.min(100, Math.trunc(n)));
}

function normalizeAnalysisStatus(value: unknown): ProcessAnalysisStatus {
  const normalized = normalizeText(value, "").toLowerCase();
  return ANALYSIS_STATUSES.find((status) => status === normalized) ?? "idle";
}

function inferDefaultAnalysisStatus(options: { hasVideo: boolean; hasAiSteps: boolean }) {
  if (options.hasAiSteps) return "completed" as const;
  if (options.hasVideo) return "idle" as const;
  return "not_available" as const;
}

function normalizeTranscript(value: unknown): Transcript | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const fullText = typeof raw.fullText === "string" ? raw.fullText.trim() : "";
  const segmentsRaw = Array.isArray(raw.segments) ? raw.segments : [];
  const segments = segmentsRaw
    .filter((s): s is Record<string, unknown> => s && typeof s === "object")
    .map((s) => ({
      startMs: Math.max(0, Math.trunc(Number(s.startMs) || 0)),
      endMs: Math.max(0, Math.trunc(Number(s.endMs) || 0)),
      text: typeof s.text === "string" ? s.text.trim() : "",
    }))
    .filter((s) => s.text.length > 0);
  if (!fullText && segments.length === 0) return null;
  return {
    fullText: fullText || segments.map((s) => s.text).join(" ").trim(),
    segments,
  };
}

function nowIsoTimestamp() {
  return new Date().toISOString();
}

export function createDefaultProcessAnalysisState(options: {
  hasVideo: boolean;
  hasAiSteps: boolean;
  timestamp?: string;
}): ProcessAnalysisState {
  const status = inferDefaultAnalysisStatus({
    hasVideo: options.hasVideo,
    hasAiSteps: options.hasAiSteps,
  });
  const now = normalizeOptionalIsoTimestamp(options.timestamp) || nowIsoTimestamp();

  return {
    status,
    progress: status === "completed" ? 100 : 0,
    message:
      status === "not_available"
        ? "No video available for Gemini analysis."
        : status === "completed"
          ? "Analysis completed."
          : null,
    error: null,
    model: null,
    startedAt: status === "completed" ? now : null,
    completedAt: status === "completed" ? now : null,
    updatedAt: now,
    attempt: 0,
  };
}

type NormalizeAnalysisOptions = {
  hasVideo: boolean;
  hasAiSteps: boolean;
  fallbackTimestamp?: string;
};

export function normalizeProcessAnalysisState(
  value: unknown,
  options: NormalizeAnalysisOptions
): ProcessAnalysisState {
  const fallbackTimestamp = normalizeOptionalIsoTimestamp(options.fallbackTimestamp) || nowIsoTimestamp();
  const defaults = createDefaultProcessAnalysisState({
    hasVideo: options.hasVideo,
    hasAiSteps: options.hasAiSteps,
    timestamp: fallbackTimestamp,
  });

  if (!isRecord(value)) {
    return defaults;
  }

  const rawStatus = normalizeAnalysisStatus(value.status);
  let status = rawStatus;
  if (options.hasAiSteps) {
    status = "completed";
  } else if (!options.hasVideo && status !== "completed") {
    status = "not_available";
  } else if (options.hasVideo && status === "not_available") {
    status = "idle";
  }

  let progress = clampAnalysisProgress(value.progress, defaults.progress);
  if (status === "completed") progress = 100;
  if (status === "not_available") progress = 0;

  let startedAt = normalizeOptionalIsoTimestamp(value.startedAt);
  let completedAt = normalizeOptionalIsoTimestamp(value.completedAt);

  if (isRunningAnalysisStatus(status) && !startedAt) {
    startedAt = fallbackTimestamp;
  }
  if ((status === "completed" || status === "failed") && !completedAt) {
    completedAt = fallbackTimestamp;
  }
  if (isRunningAnalysisStatus(status)) {
    completedAt = null;
  }

  const message = normalizeNullableText(value.message, 500);
  const error = normalizeNullableText(value.error, 1000);
  const model = normalizeNullableText(value.model, 180);
  const updatedAt = normalizeOptionalIsoTimestamp(value.updatedAt) || fallbackTimestamp;
  const attempt = Math.max(0, normalizeInteger(value.attempt, 0));

  return {
    status,
    progress,
    message:
      message ??
      (status === "not_available"
        ? "No video available for Gemini analysis."
        : status === "completed"
          ? "Analysis completed."
          : null),
    error: status === "completed" ? null : error,
    model,
    startedAt,
    completedAt,
    updatedAt,
    attempt,
  };
}

function normalizeTabId(value: unknown, fallback: number) {
  const n = normalizeFiniteNumber(value);
  if (n === null) return fallback;
  return Math.trunc(n);
}

function normalizeArea(value: unknown): TraceArea {
  const area = normalizeText(value, "unknown").toLowerCase();
  if (
    area === "header" ||
    area === "sidebar" ||
    area === "navigation" ||
    area === "main" ||
    area === "footer" ||
    area === "form" ||
    area === "content"
  ) {
    return area;
  }
  return "unknown";
}

function normalizeTracePrimitive(value: unknown): TracePrimitive {
  if (typeof value === "string") return value.slice(0, MAX_TEXT_LENGTH);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean" || value === null) return value;
  return null;
}

function normalizeAiStepMillis(value: unknown) {
  const n = normalizeFiniteNumber(value);
  if (n === null) return undefined;
  return Math.max(0, Math.trunc(n));
}

function normalizeAiStepConfidence(value: unknown) {
  const n = normalizeFiniteNumber(value);
  if (n === null) return undefined;
  return Math.max(0, Math.min(1, n));
}

function normalizeAiStepUrl(value: unknown) {
  const text = normalizeNullableText(value, 2000);
  if (!text) return undefined;

  try {
    const parsed = new URL(text);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function normalizeAiWorkflowStep(value: unknown): AiWorkflowStep | null {
  if (!isRecord(value)) return null;

  const kind = normalizeNullableText(value.kind, 80);
  const title = normalizeNullableText(value.title, 200);
  const description = normalizeNullableText(value.description, 500);
  if (!kind || !title || !description) return null;

  const startMs = normalizeAiStepMillis(value.startMs);
  const rawEndMs = normalizeAiStepMillis(value.endMs);
  const endMs =
    startMs !== undefined && rawEndMs !== undefined
      ? Math.max(startMs, rawEndMs)
      : rawEndMs;

  return {
    kind,
    title,
    description,
    startMs,
    endMs,
    confidence: normalizeAiStepConfidence(value.confidence),
    pageUrl: normalizeAiStepUrl(value.pageUrl),
    intent: normalizeNullableText(value.intent, 400) ?? undefined,
    uiAction: normalizeNullableText(value.uiAction, 240) ?? undefined,
    target: normalizeNullableText(value.target, 600) ?? undefined,
    evidence: normalizeNullableText(value.evidence, 1000) ?? undefined,
  };
}

export function normalizeAiWorkflowSteps(input: unknown): AiWorkflowStep[] {
  if (!Array.isArray(input)) return [];

  const normalized: AiWorkflowStep[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const step = normalizeAiWorkflowStep(input[index]);
    if (!step) continue;
    normalized.push(step);
    if (normalized.length >= 200) break;
  }

  return normalized;
}

function normalizeDetails(details: unknown, maxEntries = MAX_DETAILS_PER_ACTIVITY) {
  if (!isRecord(details)) return {};

  const normalized: Record<string, TracePrimitive> = {};
  for (const [key, value] of Object.entries(details)) {
    if (Object.keys(normalized).length >= maxEntries) break;
    normalized[key] = normalizeTracePrimitive(value);
  }

  return normalized;
}

function normalizeActivityAction(type: string, details: Record<string, TracePrimitive>) {
  if (type === "ui.click") {
    if (details.isButton) return "click button";
    if (details.isLink) return "click link";
    return "click";
  }
  if (type === "ui.keydown") return "keyboard input";
  if (type === "ui.input") return "text input";
  if (type === "ui.change") return "field change";
  if (type === "ui.submit") return "submit form";
  if (type === "page.navigation") return "page navigation";
  if (type === "page.visibility") return "page visibility";
  if (type === "page.dom_summary") return "page dom summary";
  if (type === "tab.activated") return "tab activated";
  if (type === "tab.updated") return "tab updated";
  return "activity";
}

export function normalizeActivities(input: unknown): ProcessActivity[] {
  if (!Array.isArray(input)) return [];

  const normalized: ProcessActivity[] = [];

  for (const entry of input) {
    if (normalized.length >= MAX_ACTIVITY_COUNT) break;
    if (!isRecord(entry)) continue;

    normalized.push({
      type: normalizeText(entry.type, "unknown"),
      action: normalizeText(entry.action, "unknown"),
      timestamp: normalizeIsoTimestamp(entry.timestamp, new Date(0).toISOString()),
      elapsedMs: normalizeFiniteNumber(entry.elapsedMs),
      area: normalizeText(entry.area, "unknown"),
      target: normalizeText(entry.target, "unknown"),
      label: normalizeNullableText(entry.label),
      selector: normalizeNullableText(entry.selector),
      url: normalizeNullableText(entry.url),
      pageTitle: normalizeNullableText(entry.pageTitle),
      details: normalizeDetails(entry.details),
    });
  }

  return normalized;
}

function normalizeTraceType(value: unknown): TraceEventType {
  const raw = normalizeText(value, "ui.unknown").toLowerCase();

  if (
    raw === "ui.click" ||
    raw === "ui.keydown" ||
    raw === "ui.input" ||
    raw === "ui.change" ||
    raw === "ui.submit" ||
    raw === "page.navigation" ||
    raw === "page.visibility" ||
    raw === "page.dom_summary" ||
    raw === "tab.activated" ||
    raw === "tab.updated"
  ) {
    return raw;
  }

  if (raw === "click") return "ui.click";
  if (raw === "keydown") return "ui.keydown";
  if (raw.startsWith("keyboard.")) return "ui.keydown";
  if (raw === "input") return "ui.input";
  if (raw === "change") return "ui.change";
  if (raw === "submit") return "ui.submit";

  return "ui.unknown";
}

function normalizeKeyClass(value: unknown): KeyClass {
  const text = normalizeText(value, "unknown").toLowerCase();
  if (text === "char" || text === "control" || text === "nav") return text;
  return "unknown";
}

function normalizeBoolean(value: unknown, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}

function normalizeAreaSource(value: unknown): EventAreaSource | undefined {
  const source = normalizeText(value, "").toLowerCase();
  if (source === "target" || source === "last_interaction" || source === "fallback") {
    return source;
  }
  return undefined;
}

function normalizeTraceEventDetails(type: TraceEventType, details: unknown) {
  const raw = isRecord(details) ? details : {};
  const input = normalizeDetails(raw, 30);
  const areaSource = normalizeAreaSource(input.areaSource);

  if (type === "ui.click") {
    return {
      button: normalizeFiniteNumber(input.button),
      x: normalizeFiniteNumber(input.x),
      y: normalizeFiniteNumber(input.y),
      role: normalizeNullableText(input.role),
      isButton: normalizeBoolean(input.isButton),
      isLink: normalizeBoolean(input.isLink),
      tagName: normalizeNullableText(input.tagName),
      inputType: normalizeNullableText(input.inputType),
      testId: normalizeNullableText(input.testId),
      nameAttr: normalizeNullableText(input.nameAttr),
      hasAriaLabel: normalizeBoolean(input.hasAriaLabel),
      hrefPath: normalizeNullableText(input.hrefPath, 500),
      textSnippet: normalizeNullableText(input.textSnippet, 240),
      isContentEditable: normalizeBoolean(input.isContentEditable),
      targetFingerprint: normalizeNullableText(input.targetFingerprint, 120),
      selectorHint: normalizeNullableText(raw.selectorHint, 500),
      areaSource,
    };
  }

  if (type === "ui.keydown") {
    return {
      code: normalizeNullableText(input.code),
      key: normalizeNullableText(raw.key, 120),
      keyClass: normalizeKeyClass(input.keyClass),
      ctrlKey: normalizeBoolean(input.ctrlKey),
      altKey: normalizeBoolean(input.altKey),
      shiftKey: normalizeBoolean(input.shiftKey),
      metaKey: normalizeBoolean(input.metaKey),
      sensitive: normalizeBoolean(input.sensitive),
      selectorHint: normalizeNullableText(raw.selectorHint, 500),
      areaSource,
    };
  }

  if (type === "ui.input") {
    return {
      inputType: normalizeNullableText(input.inputType),
      valueLength: normalizeFiniteNumber(input.valueLength),
      value: normalizeNullableText(raw.value, MAX_INPUT_VALUE_LENGTH),
      selectionStart: normalizeFiniteNumber(raw.selectionStart),
      selectionEnd: normalizeFiniteNumber(raw.selectionEnd),
      sensitive: normalizeBoolean(input.sensitive),
      selectorHint: normalizeNullableText(raw.selectorHint, 500),
      areaSource,
    };
  }

  if (type === "ui.change") {
    return {
      valueLength: normalizeFiniteNumber(input.valueLength),
      value: normalizeNullableText(raw.value, MAX_INPUT_VALUE_LENGTH),
      selectionStart: normalizeFiniteNumber(raw.selectionStart),
      selectionEnd: normalizeFiniteNumber(raw.selectionEnd),
      sensitive: normalizeBoolean(input.sensitive),
      selectorHint: normalizeNullableText(raw.selectorHint, 500),
      areaSource,
    };
  }

  if (type === "ui.submit") {
    return {
      method: normalizeNullableText(input.method),
      areaSource,
    };
  }

  if (type === "page.navigation") {
    const trigger = normalizeText(input.trigger, "load").toLowerCase();
    const normalizedTrigger =
      trigger === "history" || trigger === "hashchange" || trigger === "tab-update" || trigger === "initial_snapshot"
        ? trigger
        : "load";

    return {
      fromUrl: normalizeNullableText(input.fromUrl),
      toUrl: normalizeNullableText(input.toUrl),
      trigger: normalizedTrigger,
      areaSource,
    };
  }

  if (type === "page.visibility") {
    return {
      visibility: normalizeText(input.visibility, "visible").toLowerCase() === "hidden" ? "hidden" : "visible",
      areaSource,
    };
  }

  if (type === "page.dom_summary") {
    const changeReasonRaw = normalizeText(input.changeReason, "").toLowerCase();
    const changeReason =
      changeReasonRaw === "signature_change" ||
      changeReasonRaw === "interactive_delta" ||
      changeReasonRaw === "heartbeat" ||
      changeReasonRaw === "post_interaction"
        ? changeReasonRaw
        : null;

    return {
      interactiveCount: Math.max(0, normalizeInteger(input.interactiveCount)),
      formCount: Math.max(0, normalizeInteger(input.formCount)),
      headingCount: Math.max(0, normalizeInteger(input.headingCount)),
      buttonCount: Math.max(0, normalizeInteger(input.buttonCount)),
      linkCount: Math.max(0, normalizeInteger(input.linkCount)),
      domSignature: normalizeText(input.domSignature, "unknown", 120),
      changeReason,
      areaSource,
    };
  }

  if (type === "tab.activated") {
    return {
      windowId: normalizeFiniteNumber(input.windowId),
      previousTabId: normalizeFiniteNumber(input.previousTabId),
      source: normalizeNullableText(input.source),
      contextConfidence: normalizeFiniteNumber(input.contextConfidence),
    };
  }

  if (type === "tab.updated") {
    return {
      status: normalizeNullableText(input.status),
      changedUrl: normalizeNullableText(input.changedUrl),
      source: normalizeNullableText(input.source),
      contextConfidence: normalizeFiniteNumber(input.contextConfidence),
    };
  }

  return input;
}

function normalizeTraceEvent(
  entry: Record<string, unknown>,
  index: number,
  options: { sessionId: string; defaultTabId: number; startedAtMs: number; fallbackTimestamp: string }
): TraceEvent {
  const timestamp = normalizeIsoTimestamp(entry.timestamp, options.fallbackTimestamp);
  const computedElapsed = Math.max(0, Date.parse(timestamp) - options.startedAtMs);
  const elapsedMs = Math.max(0, normalizeFiniteNumber(entry.elapsedMs) ?? computedElapsed);
  const type = normalizeTraceType(entry.type);

  return {
    eventId: normalizeText(entry.eventId, `${options.sessionId}-event-${index}`, 140),
    sessionId: normalizeText(entry.sessionId, options.sessionId, 120),
    type,
    timestamp,
    elapsedMs,
    tabId: normalizeTabId(entry.tabId, options.defaultTabId),
    url: normalizeNullableText(entry.url, 2000),
    pageTitle: normalizeNullableText(entry.pageTitle, 280),
    area: normalizeArea(entry.area),
    target: normalizeNullableText(entry.target, 500),
    selector: normalizeNullableText(entry.selector, 500),
    label: normalizeNullableText(entry.label, 280),
    details: normalizeTraceEventDetails(type, entry.details),
  } as TraceEvent;
}

export function normalizeRawEvents(
  input: unknown,
  options?: {
    sessionId?: string;
    defaultTabId?: number;
    startedAt?: string;
  }
): TraceEvent[] {
  if (!Array.isArray(input)) return [];

  const startedAt = normalizeIsoTimestamp(options?.startedAt, new Date().toISOString());
  const startedAtMs = Date.parse(startedAt);
  const sessionId = normalizeText(options?.sessionId, `session-${randomUUID()}`, 120);
  const defaultTabId = options?.defaultTabId ?? -1;

  const normalized: TraceEvent[] = [];
  for (const entry of input) {
    if (normalized.length >= MAX_RAW_EVENTS) break;
    if (!isRecord(entry)) continue;

    normalized.push(
      normalizeTraceEvent(entry, normalized.length, {
        sessionId,
        defaultTabId,
        startedAtMs,
        fallbackTimestamp: startedAt,
      })
    );
  }

  return normalized;
}

function normalizeSemanticKind(value: unknown): SemanticActionKind {
  const kind = normalizeText(value, "unknown").toLowerCase();
  if (
    kind === "navigate" ||
    kind === "click_button" ||
    kind === "click_link" ||
    kind === "form_edit" ||
    kind === "form_submit" ||
    kind === "search" ||
    kind === "open_menu" ||
    kind === "switch_tab"
  ) {
    return kind;
  }
  return "unknown";
}

export function normalizeSemanticActions(input: unknown): SemanticAction[] {
  if (!Array.isArray(input)) return [];

  const normalized: SemanticAction[] = [];

  for (const entry of input) {
    if (normalized.length >= MAX_SEMANTIC_ACTIONS) break;
    if (!isRecord(entry)) continue;

    const startMs = Math.max(0, normalizeFiniteNumber(entry.startMs) ?? 0);
    const endMs = Math.max(startMs, normalizeFiniteNumber(entry.endMs) ?? startMs);
    const evidence = Array.isArray(entry.evidenceEventIds)
      ? entry.evidenceEventIds
          .map((id) => normalizeText(id, "", 140))
          .filter(Boolean)
          .slice(0, 32)
      : [];

    normalized.push({
      actionId: normalizeText(entry.actionId, `action-${normalized.length}`, 140),
      startMs,
      endMs,
      tabId: normalizeTabId(entry.tabId, -1),
      kind: normalizeSemanticKind(entry.kind),
      description: normalizeText(entry.description, "Unknown action", 320),
      confidence: Math.min(1, Math.max(0, normalizeFiniteNumber(entry.confidence) ?? 0.5)),
      url: normalizeNullableText(entry.url, 2000),
      area: normalizeText(entry.area, "unknown", 120),
      evidenceEventIds: evidence,
      confidenceReason: normalizeNullableText(entry.confidenceReason, 320) ?? undefined,
      context: isRecord(entry.context)
        ? {
            targetFingerprint:
              normalizeNullableText(entry.context.targetFingerprint, 120) ?? undefined,
            pagePath: normalizeNullableText(entry.context.pagePath, 1200) ?? undefined,
          }
        : undefined,
    });
  }

  return normalized;
}

export function buildTraceStats(rawEvents: TraceEvent[]): SessionTraceStats {
  const uniqueTabs = new Set<number>();
  let navigationCount = 0;
  let keyboardCount = 0;
  let domSummaryCount = 0;

  for (const event of rawEvents) {
    uniqueTabs.add(event.tabId);
    if (event.type === "page.navigation") navigationCount += 1;
    if (event.type === "ui.keydown") keyboardCount += 1;
    if (event.type === "page.dom_summary") domSummaryCount += 1;
  }

  return {
    tabCount: uniqueTabs.size,
    eventCount: rawEvents.length,
    navigationCount,
    keyboardCount,
    domSummaryCount,
  };
}

function normalizeNavigationTrigger(value: unknown): PageNavigationEvent["details"]["trigger"] {
  const trigger = normalizeText(value, "load").toLowerCase();
  if (trigger === "history" || trigger === "hashchange" || trigger === "tab-update" || trigger === "initial_snapshot") {
    return trigger;
  }
  return "load";
}

function normalizeCompactActionType(value: unknown): CompactActionType | null {
  const type = normalizeText(value, "").toLowerCase();
  if (type === "page.navigation" || type === "tab.activated" || type === "ui.click") {
    return type;
  }
  if (type === "ui.keydown") return "keyboard.keydown";
  if (type.startsWith("keyboard.")) return type as CompactActionType;
  return null;
}

function normalizeUrlTable(input: unknown) {
  if (!isRecord(input)) return {};
  const table: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    const ref = normalizeText(key, "", 40);
    const url = normalizeNullableText(value, 2000);
    if (!ref || !url) continue;
    table[ref] = url;
  }
  return table;
}

function compactTraceForStorage(trace: SessionTraceV2): SessionTraceV3 {
  const deterministicPlan = trace.deterministicPlan ?? buildDeterministicPlan(trace.rawEvents);
  const urlTable: Record<string, string> = {};
  const urlToRef = new Map<string, string>();
  let nextUrlIndex = 1;

  const toUrlRef = (urlValue: string | null) => {
    const url = normalizeNullableText(urlValue, 2000);
    if (!url) return null;
    const existing = urlToRef.get(url);
    if (existing) return existing;
    const ref = `u${nextUrlIndex++}`;
    urlToRef.set(url, ref);
    urlTable[ref] = url;
    return ref;
  };

  const kept: CompactTraceAction[] = [];
  let keptEventCount = 0;
  let dedupedClickCount = 0;

  for (const event of trace.rawEvents) {
    const t = Math.max(0, Math.trunc(event.elapsedMs));
    const tabId = Math.trunc(event.tabId);

    if (event.type === "page.navigation") {
      const navUrl =
        typeof event.details.toUrl === "string" && event.details.toUrl ? event.details.toUrl : event.url;
      const action: CompactTraceAction = {
        t,
        type: "page.navigation",
        tabId,
        urlRef: toUrlRef(navUrl),
      };
      const trigger = normalizeNavigationTrigger(event.details.trigger);
      if (trigger !== "load") {
        action.trigger = trigger;
      }
      kept.push(action);
      keptEventCount += 1;
      continue;
    }

    if (event.type === "tab.activated") {
      kept.push({
        t,
        type: "tab.activated",
        tabId,
        urlRef: toUrlRef(event.url),
      });
      keptEventCount += 1;
      continue;
    }

    if (event.type === "ui.keydown") {
      const keyAction: CompactTraceAction = {
        t,
        type: "keyboard.keydown",
        tabId,
        urlRef: toUrlRef(event.url),
      };
      const keyVal = normalizeNullableText(event.details.code, 120)
        || normalizeNullableText(event.details.key, 120);
      if (keyVal) keyAction.key = keyVal;
      const codeVal = normalizeNullableText(event.details.code, 120);
      if (codeVal) keyAction.code = codeVal;
      const kc = event.details.keyClass;
      if (kc === "char" || kc === "control" || kc === "nav") keyAction.keyClass = kc;
      if (event.details.ctrlKey) keyAction.ctrlKey = true;
      if (event.details.altKey) keyAction.altKey = true;
      if (event.details.shiftKey) keyAction.shiftKey = true;
      if (event.details.metaKey) keyAction.metaKey = true;
      const selectorHint = normalizeNullableText(event.details.selectorHint, 500);
      if (selectorHint) keyAction.selector = selectorHint;
      kept.push(keyAction);
      keptEventCount += 1;
      continue;
    }

    if (event.type !== "ui.click") {
      continue;
    }

    const action: CompactTraceAction = {
      t,
      type: "ui.click",
      tabId,
      urlRef: toUrlRef(event.url),
    };

    const selector = normalizeNullableText(event.selector, 500);
    if (selector) action.selector = selector;

    const button = normalizeFiniteNumber(event.details.button);
    if (button !== null) action.button = Math.trunc(button);

    const x = normalizeFiniteNumber(event.details.x);
    if (x !== null) action.x = Math.trunc(x);

    const y = normalizeFiniteNumber(event.details.y);
    if (y !== null) action.y = Math.trunc(y);

    const textSnippet = normalizeNullableText(event.details.textSnippet, 240);
    if (textSnippet) action.textSnippet = textSnippet;

    const previous = kept[kept.length - 1];
    if (
      previous &&
      previous.type === "ui.click" &&
      previous.tabId === action.tabId &&
      previous.urlRef === action.urlRef &&
      (previous.selector || null) === (action.selector || null) &&
      Math.abs(action.t - previous.t) <= CLICK_DEDUPE_WINDOW_MS
    ) {
      previous.count = Math.max(1, Math.trunc(previous.count ?? 1)) + 1;
      dedupedClickCount += 1;
      keptEventCount += 1;
      continue;
    }

    kept.push(action);
    keptEventCount += 1;
  }

  return {
    version: "3.0",
    sessionId: trace.sessionId,
    startedAt: trace.startedAt,
    completedAt: trace.completedAt,
    urlTable,
    actions: kept,
    deterministicPlan,
    stats: {
      inputEventCount: trace.rawEvents.length,
      keptEventCount,
      storedActionCount: kept.length,
      dedupedClickCount,
    },
    videoOffsetMs: trace.videoOffsetMs,
  };
}

function inflateRawEventsFromCompactTrace(
  input: SessionTraceV3,
  options: { sessionId: string; defaultTabId: number; startedAt: string }
): TraceEvent[] {
  const actions = Array.isArray(input.actions) ? input.actions : [];
  const urlTable = normalizeUrlTable(input.urlTable);
  const startedAtMs = Date.parse(options.startedAt);
  const fallbackStartedAtMs = Number.isFinite(startedAtMs) ? startedAtMs : Date.parse(new Date().toISOString());

  const rawEvents: TraceEvent[] = [];
  for (const entry of actions) {
    if (rawEvents.length >= MAX_RAW_EVENTS) break;
    if (!isRecord(entry)) continue;

    const type = normalizeCompactActionType(entry.type);
    if (!type) continue;

    const elapsedMs = Math.max(0, normalizeInteger(entry.t, 0));
    const tabId = normalizeTabId(entry.tabId, options.defaultTabId);
    const urlRef = normalizeNullableText(entry.urlRef, 40);
    const url = urlRef && urlTable[urlRef] ? urlTable[urlRef] : null;
    const timestamp = new Date(fallbackStartedAtMs + elapsedMs).toISOString();
    const eventId = `${options.sessionId}-action-${rawEvents.length}`;
    const selector = type === "ui.click" ? normalizeNullableText(entry.selector, 500) : null;

    if (type === "page.navigation") {
      rawEvents.push({
        eventId,
        sessionId: options.sessionId,
        type: "page.navigation",
        timestamp,
        elapsedMs,
        tabId,
        url,
        pageTitle: null,
        area: "unknown",
        target: null,
        selector: null,
        label: null,
        details: {
          fromUrl: null,
          toUrl: url,
          trigger: normalizeNavigationTrigger(entry.trigger),
        },
      });
      continue;
    }

    if (type === "tab.activated") {
      rawEvents.push({
        eventId,
        sessionId: options.sessionId,
        type: "tab.activated",
        timestamp,
        elapsedMs,
        tabId,
        url,
        pageTitle: null,
        area: "navigation",
        target: null,
        selector: null,
        label: null,
        details: {
          windowId: null,
          previousTabId: null,
          source: null,
          contextConfidence: null,
        },
      });
      continue;
    }

    if (type === "ui.click") {
      rawEvents.push({
        eventId,
        sessionId: options.sessionId,
        type: "ui.click",
        timestamp,
        elapsedMs,
        tabId,
        url,
        pageTitle: null,
        area: "unknown",
        target: null,
        selector,
        label: null,
        details: {
          button: normalizeFiniteNumber(entry.button),
          x: normalizeFiniteNumber(entry.x),
          y: normalizeFiniteNumber(entry.y),
          role: null,
          isButton: false,
          isLink: false,
          tagName: null,
          inputType: null,
          testId: null,
          nameAttr: null,
          hasAriaLabel: false,
          hrefPath: null,
          textSnippet: normalizeNullableText(entry.textSnippet, 240),
          isContentEditable: false,
          targetFingerprint: null,
        },
      });
      continue;
    }

    rawEvents.push({
      eventId,
      sessionId: options.sessionId,
      type: "ui.keydown",
      timestamp,
      elapsedMs,
      tabId,
      url,
      pageTitle: null,
      area: "unknown",
      target: null,
      selector: normalizeNullableText(entry.selector, 500),
      label: null,
      details: {
        code: normalizeNullableText(entry.code, 120),
        key: normalizeNullableText(entry.key, 120),
        keyClass: normalizeKeyClass(entry.keyClass),
        ctrlKey: normalizeBoolean(entry.ctrlKey),
        altKey: normalizeBoolean(entry.altKey),
        shiftKey: normalizeBoolean(entry.shiftKey),
        metaKey: normalizeBoolean(entry.metaKey),
        sensitive: false,
        selectorHint: normalizeNullableText(entry.selector, 500),
      },
    });
  }

  return rawEvents;
}

export function normalizeTraceV2(
  input: unknown,
  options?: {
    startedAt?: string;
    completedAt?: string;
    sessionId?: string;
    defaultTabId?: number;
  }
): SessionTraceV2 | null {
  if (!isRecord(input)) return null;

  const startedAt = normalizeIsoTimestamp(input.startedAt, options?.startedAt ?? new Date().toISOString());
  const completedAt = normalizeIsoTimestamp(input.completedAt, options?.completedAt ?? startedAt);
  const sessionId = normalizeText(
    input.sessionId,
    normalizeText(options?.sessionId, `session-${randomUUID()}`, 120),
    120
  );

  const isCompactTrace = Array.isArray(input.actions) && isRecord(input.urlTable);
  const rawEvents = isCompactTrace
    ? inflateRawEventsFromCompactTrace(input as SessionTraceV3, {
        sessionId,
        defaultTabId: options?.defaultTabId ?? -1,
        startedAt,
      })
    : normalizeRawEvents(input.rawEvents, {
        sessionId,
        defaultTabId: options?.defaultTabId ?? -1,
        startedAt,
      });

  let semanticActions = normalizeSemanticActions(input.semanticActions);
  if (semanticActions.length === 0 && rawEvents.length > 0) {
    semanticActions = deriveSemanticActions(rawEvents).slice(0, MAX_SEMANTIC_ACTIONS);
  }
  const deterministicPlan =
    normalizeDeterministicPlan(input.deterministicPlan) ??
    (rawEvents.length > 0 ? buildDeterministicPlan(rawEvents) : null);

  const videoOffsetMs =
    typeof input.videoOffsetMs === "number" && Number.isFinite(input.videoOffsetMs)
      ? Math.max(0, Math.trunc(input.videoOffsetMs))
      : 0;

  return {
    version: "2.0",
    sessionId,
    startedAt,
    completedAt,
    rawEvents,
    semanticActions,
    deterministicPlan,
    stats: buildTraceStats(rawEvents),
    videoOffsetMs,
  };
}

export function activitiesFromRawEvents(rawEvents: TraceEvent[]): ProcessActivity[] {
  const activities: ProcessActivity[] = [];
  // Track last DOM signature per tab to deduplicate heartbeat summaries
  const lastDomSignatureByTab = new Map<number, string>();

  for (const event of rawEvents) {
    if (activities.length >= MAX_ACTIVITY_COUNT) break;

    // Filter redundant heartbeat DOM summaries with unchanged signatures
    if (event.type === "page.dom_summary") {
      const sig = typeof event.details.domSignature === "string" ? event.details.domSignature : "";
      const reason = event.details.changeReason;
      const lastSig = lastDomSignatureByTab.get(event.tabId);
      if (reason === "heartbeat" && sig === lastSig) continue;
      lastDomSignatureByTab.set(event.tabId, sig);
    }

    activities.push({
      type: event.type,
      action: normalizeActivityAction(event.type, event.details),
      timestamp: event.timestamp,
      elapsedMs: event.elapsedMs,
      area: event.area,
      target: event.target || "unknown",
      label: event.label,
      selector: event.selector,
      url: event.url,
      pageTitle: event.pageTitle,
      details: normalizeDetails(event.details),
    });
  }

  return activities;
}

function mapLegacyActivityType(type: string): TraceEventType {
  const normalized = type.toLowerCase();
  if (normalized === "click") return "ui.click";
  if (normalized === "keydown") return "ui.keydown";
  if (normalized === "keyboard.keydown") return "ui.keydown";
  if (normalized === "input") return "ui.input";
  if (normalized === "change") return "ui.change";
  if (normalized === "submit") return "ui.submit";
  if (normalized === "page.navigation") return "page.navigation";
  if (normalized === "tab.activated") return "tab.activated";
  return "ui.unknown";
}

export function buildTraceFromLegacyActivities(
  activities: ProcessActivity[],
  options: {
    startedAt: string;
    completedAt: string;
    sessionId?: string;
    defaultTabId?: number;
  }
): SessionTraceV2 | null {
  if (!Array.isArray(activities) || activities.length === 0) return null;

  const startedAt = normalizeIsoTimestamp(options.startedAt, new Date().toISOString());
  const completedAt = normalizeIsoTimestamp(options.completedAt, startedAt);
  const sessionId = normalizeText(options.sessionId, `legacy-${randomUUID()}`, 120);

  const rawSeed = activities.slice(0, MAX_RAW_EVENTS).map((activity, index) => ({
    eventId: `${sessionId}-legacy-${index}`,
    sessionId,
    type: mapLegacyActivityType(activity.type),
    timestamp: activity.timestamp,
    elapsedMs: activity.elapsedMs,
    tabId: options.defaultTabId ?? -1,
    url: activity.url,
    pageTitle: activity.pageTitle,
    area: activity.area,
    target: activity.target,
    selector: activity.selector,
    label: activity.label,
    details: activity.details,
  }));

  const rawEvents = normalizeRawEvents(rawSeed, {
    sessionId,
    defaultTabId: options.defaultTabId ?? -1,
    startedAt,
  });

  const semanticActions = deriveSemanticActions(rawEvents).slice(0, MAX_SEMANTIC_ACTIONS);

  return {
    version: "2.0",
    sessionId,
    startedAt,
    completedAt,
    rawEvents,
    semanticActions,
    deterministicPlan: buildDeterministicPlan(rawEvents),
    stats: buildTraceStats(rawEvents),
  };
}

function normalizeVideoRef(video: unknown): ProcessVideo | null {
  if (!isRecord(video)) return null;
  const mimeType = normalizeText(video.mimeType, "");
  const fileName = normalizeText(video.fileName, "");
  const sizeRaw = normalizeFiniteNumber(video.sizeBytes);
  const sizeBytes = sizeRaw === null ? null : Math.max(0, Math.trunc(sizeRaw));
  if (!mimeType || !fileName || sizeBytes === null) return null;
  return { mimeType, fileName: (fileName.split("/").pop() || fileName), sizeBytes };
}

export async function getProcessResult(id: string, ownerId?: string | null) {
  try {
    const content = await storage.getText(getProcessKey(id, ownerId));
    if (!content) return null;
    const parsed = JSON.parse(content) as Partial<ProcessPayload>;

    const sourceTabIdRaw = normalizeFiniteNumber(parsed.sourceTabId);
    const sourceTabId = sourceTabIdRaw === null ? null : Math.trunc(sourceTabIdRaw);
    const traceRecord = isRecord(parsed.trace as unknown)
      ? (parsed.trace as Record<string, unknown>)
      : null;
    const traceWasCompact = Boolean(
      traceRecord && Array.isArray(traceRecord["actions"]) && isRecord(traceRecord["urlTable"])
    );
    const traceHadDeterministicPlan = Boolean(
      traceRecord && normalizeDeterministicPlan(traceRecord["deterministicPlan"])
    );

    const startedAtInput = normalizeIsoTimestamp(parsed.startedAt, new Date(0).toISOString());
    const completedAtInput = normalizeIsoTimestamp(parsed.completedAt, startedAtInput);
    const note = normalizeText(parsed.note, "");
    let migratedLegacyVideo = false;
    let video = normalizeVideoRef(parsed.video);
    if (!video && isRecord(parsed.video as unknown)) {
      const videoRecord = parsed.video as Record<string, unknown>;
      const mimeType = normalizeText(videoRecord.mimeType, "");
      const legacyBase64Raw = videoRecord["base64"];
      const legacyBase64 = typeof legacyBase64Raw === "string" ? legacyBase64Raw.trim() : "";
      if (mimeType && legacyBase64) {
        const bytes = Buffer.from(legacyBase64, "base64");
        if (bytes.byteLength > 0) {
          video = await writeProcessVideoFile(id, { mimeType, bytes }, ownerId);
          migratedLegacyVideo = true;
        }
      }
    }

    let activities = normalizeActivities(parsed.activities);
    let trace = normalizeTraceV2(parsed.trace, {
      startedAt: startedAtInput,
      completedAt: completedAtInput,
      defaultTabId: sourceTabId ?? -1,
    });

    if (!trace && activities.length > 0) {
      trace = buildTraceFromLegacyActivities(activities, {
        startedAt: startedAtInput,
        completedAt: completedAtInput,
        defaultTabId: sourceTabId ?? -1,
      });
    }

    if (trace && activities.length === 0) {
      activities = activitiesFromRawEvents(trace.rawEvents);
    }

    const startedAt = trace?.startedAt ?? startedAtInput;
    const completedAt = trace?.completedAt ?? completedAtInput;

    const parsedRecord = parsed as Record<string, unknown>;
    const aiSteps = normalizeAiWorkflowSteps(parsedRecord.aiSteps);
    const analysis = normalizeProcessAnalysisState(parsedRecord.analysis, {
      hasVideo: Boolean(video),
      hasAiSteps: aiSteps.length > 0,
      fallbackTimestamp: completedAt,
    });

    const transcript = normalizeTranscript(parsedRecord.transcript);

    const normalizedPayload = {
      sourceTabId,
      startedAt,
      completedAt,
      note,
      video,
      activities,
      trace: trace ?? null,
      aiSteps: aiSteps.length > 0 ? aiSteps : null,
      analysis,
      transcript: transcript ?? undefined,
    } satisfies ProcessPayload;
    const migratedLegacyTrace = Boolean(trace && (!traceWasCompact || !traceHadDeterministicPlan));
    const rawAnalysis = isRecord(parsedRecord.analysis) ? parsedRecord.analysis : null;
    const migratedAnalysis = !rawAnalysis || JSON.stringify(rawAnalysis) !== JSON.stringify(analysis);
    if (migratedLegacyVideo || migratedLegacyTrace || migratedAnalysis) {
      await saveProcessResult(id, normalizedPayload, ownerId);
    }
    return normalizedPayload;
  } catch {
    return null;
  }
}

export async function listProcessResults(limit = 50, ownerId?: string | null) {
  const normalizedLimit = Number.isFinite(limit) ? Math.min(200, Math.max(1, Math.trunc(limit))) : 50;

  const prefix = getProcessPrefix(ownerId);
  const keys = await storage.list(prefix);
  const ids = keys
    .filter((key) => key.endsWith(".json"))
    .map((key) => key.slice(prefix.length, -".json".length))
    .filter(Boolean);

  const records = await Promise.all(
    ids.map(async (id: string) => {
      const payload = await getProcessResult(id, ownerId);
      if (!payload) return null;
      return { id, payload };
    })
  );

  const validRecords = records.filter(
    (r): r is NonNullable<typeof r> => r !== null
  );
  return validRecords
    .sort((a, b) => Date.parse(b.payload.completedAt) - Date.parse(a.payload.completedAt))
    .slice(0, normalizedLimit);
}

export async function saveProcessVideo(id: string, video: ProcessVideoInput | null, ownerId?: string | null) {
  const current = await getProcessResult(id, ownerId);
  if (!current) return false;
  if (!video) {
    if (current.video?.fileName) {
      await deleteVideoFile(current.video.fileName, ownerId);
    }
    const nextAnalysis = normalizeProcessAnalysisState(current.analysis, {
      hasVideo: false,
      hasAiSteps: Boolean(current.aiSteps?.length),
      fallbackTimestamp: nowIsoTimestamp(),
    });
    await saveProcessResult(id, { ...current, video: null, analysis: nextAnalysis }, ownerId);
    return true;
  }
  const nextVideo = await writeProcessVideoFile(id, {
    mimeType: video.mimeType,
    bytes: video.bytes,
  }, ownerId);
  if (current.video?.fileName && current.video.fileName !== nextVideo.fileName) {
    await deleteVideoFile(current.video.fileName, ownerId);
  }
  const nextAnalysis = normalizeProcessAnalysisState(current.analysis, {
    hasVideo: true,
    hasAiSteps: Boolean(current.aiSteps?.length),
    fallbackTimestamp: nowIsoTimestamp(),
  });
  await saveProcessResult(id, { ...current, video: nextVideo, analysis: nextAnalysis }, ownerId);
  return true;
}

export async function deleteProcessResult(id: string, ownerId?: string | null) {
  const existing = await getProcessResult(id, ownerId);
  if (!existing) return false;

  if (existing.video?.fileName) {
    await deleteVideoFile(existing.video.fileName, ownerId);
  }

  try {
    await storage.delete(getProcessKey(id, ownerId));
    return true;
  } catch {
    return false;
  }
}

export async function getProcessVideoData(id: string, ownerId?: string | null) {
  const payload = await getProcessResult(id, ownerId);
  if (!payload?.video) return null;
  try {
    let bytes = await storage.getBinary(getVideoKey(payload.video.fileName, ownerId));
    // Backwards-compat: older recordings may have stored video blobs without an owner scope,
    // even if the process JSON is now namespaced. Fall back to the global key.
    if (!bytes && ownerId) {
      bytes = await storage.getBinary(getVideoKey(payload.video.fileName, null));
    }
    if (!bytes) return null;
    return {
      mimeType: payload.video.mimeType || "video/webm",
      bytes,
    };
  } catch {
    return null;
  }
}

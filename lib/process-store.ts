import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { deriveSemanticActions } from "@/lib/trace-semantics";

export type TracePrimitive = string | number | boolean | null;

export type TraceArea =
  | "header"
  | "sidebar"
  | "navigation"
  | "main"
  | "footer"
  | "form"
  | "content"
  | "unknown";

export type KeyClass = "char" | "control" | "nav" | "unknown";
export type EventAreaSource = "target" | "last_interaction" | "fallback";

export type TraceEventType =
  | "ui.click"
  | "ui.keydown"
  | "ui.input"
  | "ui.change"
  | "ui.submit"
  | "ui.copy"
  | "ui.paste"
  | "page.navigation"
  | "page.visibility"
  | "page.dom_summary"
  | "tab.activated"
  | "tab.updated"
  | "ui.unknown";

export type TraceEventBase = {
  eventId: string;
  sessionId: string;
  type: TraceEventType;
  timestamp: string;
  elapsedMs: number;
  tabId: number;
  url: string | null;
  pageTitle: string | null;
  area: TraceArea;
  target: string | null;
  selector: string | null;
  label: string | null;
  details: Record<string, TracePrimitive>;
};

type TraceEventCommon = Omit<TraceEventBase, "type" | "details">;

export type UiClickEvent = TraceEventCommon & {
  type: "ui.click";
  details: {
    button: number | null;
    x: number | null;
    y: number | null;
    role: string | null;
    isButton: boolean;
    isLink: boolean;
    tagName?: string | null;
    inputType?: string | null;
    testId?: string | null;
    nameAttr?: string | null;
    hasAriaLabel?: boolean;
    ariaLabel?: string | null;
    hrefPath?: string | null;
    textSnippet?: string | null;
    isContentEditable?: boolean;
    targetFingerprint?: string | null;
    areaSource?: EventAreaSource;
  };
};

export type UiKeyEvent = TraceEventCommon & {
  type: "ui.keydown";
  details: {
    code: string | null;
    keyClass: KeyClass;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
    sensitive: boolean;
    areaSource?: EventAreaSource;
  };
};

export type UiInputEvent = TraceEventCommon & {
  type: "ui.input";
  details: {
    inputType: string | null;
    valueLength: number | null;
    textValue: string | null;
    sensitive: boolean;
    areaSource?: EventAreaSource;
  };
};

export type UiChangeEvent = TraceEventCommon & {
  type: "ui.change";
  details: {
    valueLength: number | null;
    sensitive: boolean;
    areaSource?: EventAreaSource;
  };
};

export type UiCopyEvent = TraceEventCommon & {
  type: "ui.copy";
  details: {
    copiedText: string | null;
    areaSource?: EventAreaSource;
  };
};

export type UiPasteEvent = TraceEventCommon & {
  type: "ui.paste";
  details: {
    pastedText: string | null;
    areaSource?: EventAreaSource;
  };
};

export type UiSubmitEvent = TraceEventCommon & {
  type: "ui.submit";
  details: {
    method: string | null;
    areaSource?: EventAreaSource;
  };
};

export type PageNavigationEvent = TraceEventCommon & {
  type: "page.navigation";
  details: {
    fromUrl: string | null;
    toUrl: string | null;
    trigger: "history" | "hashchange" | "load" | "tab-update";
    areaSource?: EventAreaSource;
  };
};

export type PageVisibilityEvent = TraceEventCommon & {
  type: "page.visibility";
  details: {
    visibility: "visible" | "hidden";
    areaSource?: EventAreaSource;
  };
};

export type PageDomSummaryEvent = TraceEventCommon & {
  type: "page.dom_summary";
  details: {
    interactiveCount: number;
    formCount: number;
    headingCount: number;
    buttonCount: number;
    linkCount: number;
    domSignature: string;
    changeReason?: "signature_change" | "interactive_delta" | "heartbeat" | "post_interaction" | null;
    areaSource?: EventAreaSource;
  };
};

export type TabActivatedEvent = TraceEventCommon & {
  type: "tab.activated";
  details: {
    windowId: number | null;
    previousTabId: number | null;
    source?: string | null;
    contextConfidence?: number | null;
  };
};

export type TabUpdatedEvent = TraceEventCommon & {
  type: "tab.updated";
  details: {
    status: string | null;
    changedUrl: string | null;
    source?: string | null;
    contextConfidence?: number | null;
  };
};

export type UnknownTraceEvent = TraceEventCommon & {
  type: "ui.unknown";
  details: Record<string, TracePrimitive>;
};

export type TraceEvent =
  | UiClickEvent
  | UiKeyEvent
  | UiInputEvent
  | UiChangeEvent
  | UiCopyEvent
  | UiPasteEvent
  | UiSubmitEvent
  | PageNavigationEvent
  | PageVisibilityEvent
  | PageDomSummaryEvent
  | TabActivatedEvent
  | TabUpdatedEvent
  | UnknownTraceEvent;

export type SemanticActionKind =
  | "navigate"
  | "click_button"
  | "click_link"
  | "form_edit"
  | "form_submit"
  | "search"
  | "open_menu"
  | "switch_tab"
  | "copy"
  | "paste"
  | "unknown";

export type SemanticAction = {
  actionId: string;
  startMs: number;
  endMs: number;
  tabId: number;
  kind: SemanticActionKind;
  description: string;
  confidence: number;
  url: string | null;
  area: string;
  evidenceEventIds: string[];
  confidenceReason?: string;
  context?: {
    targetFingerprint?: string;
    pagePath?: string;
  };
};

export type SessionTraceStats = {
  tabCount: number;
  eventCount: number;
  navigationCount: number;
  keyboardCount: number;
  domSummaryCount: number;
};

export type SessionTraceV2 = {
  version: "2.0";
  sessionId: string;
  startedAt: string;
  completedAt: string;
  rawEvents: TraceEvent[];
  semanticActions: SemanticAction[];
  stats: SessionTraceStats;
};

type CompactActionType = "page.navigation" | "tab.activated" | "tab.updated" | "ui.click" | "ui.input" | "ui.copy" | "ui.paste" | `keyboard.${string}`;

type CompactTraceAction = {
  t: number;
  type: CompactActionType;
  tabId: number;
  urlRef: string | null;
  trigger?: PageNavigationEvent["details"]["trigger"];
  selector?: string;
  label?: string;
  button?: number;
  x?: number;
  y?: number;
  textSnippet?: string;
  ariaLabel?: string;
  tagName?: string;
  role?: string;
  isButton?: boolean;
  isLink?: boolean;
  hrefPath?: string;
  textValue?: string;
  copiedText?: string;
  pastedText?: string;
  count?: number;
};

type SessionTraceV3 = {
  version: "3.0";
  sessionId: string;
  startedAt: string;
  completedAt: string;
  urlTable: Record<string, string>;
  actions: CompactTraceAction[];
  stats?: {
    inputEventCount: number;
    keptEventCount: number;
    storedActionCount: number;
    dedupedClickCount: number;
  };
};

type PersistedProcessPayload = Omit<ProcessPayload, "trace"> & {
  trace: SessionTraceV3 | null;
};

export type ProcessActivity = {
  type: string;
  action: string;
  timestamp: string;
  elapsedMs: number | null;
  area: string;
  target: string;
  label: string | null;
  selector: string | null;
  url: string | null;
  pageTitle: string | null;
  details: Record<string, TracePrimitive>;
};

export type ProcessPayload = {
  sourceTabId: number | null;
  startedAt: string;
  completedAt: string;
  note: string;
  video: ProcessVideo | null;
  activities: ProcessActivity[];
  trace: SessionTraceV2 | null;
};

export type ProcessVideo = {
  mimeType: string;
  fileName: string;
  sizeBytes: number;
};

export type ProcessVideoInput = {
  mimeType: string;
  bytes: Uint8Array;
};

const STORE_DIR = path.join(process.cwd(), ".process-store");
const VIDEO_DIR = path.join(STORE_DIR, "videos");
const PROCESS_FILE_SUFFIX = ".json";
const MAX_ACTIVITY_COUNT = 5000;
const MAX_RAW_EVENTS = 15000;
const MAX_SEMANTIC_ACTIONS = 2000;
const MAX_TEXT_LENGTH = 240;
const MAX_DETAILS_PER_ACTIVITY = 20;
const CLICK_DEDUPE_WINDOW_MS = 250;

function getProcessFilePath(id: string) {
  return path.join(STORE_DIR, `${id}${PROCESS_FILE_SUFFIX}`);
}

async function ensureStoreDir() {
  await mkdir(STORE_DIR, { recursive: true });
}

async function ensureVideoDir() {
  await ensureStoreDir();
  await mkdir(VIDEO_DIR, { recursive: true });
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

function getVideoFilePath(fileName: string) {
  return path.join(VIDEO_DIR, path.basename(fileName));
}

async function writeProcessVideoFile(id: string, video: ProcessVideoInput): Promise<ProcessVideo> {
  await ensureVideoDir();
  const mimeType = normalizeText(video.mimeType, "video/webm", 120);
  const bytes = Buffer.from(video.bytes);
  const fileName = getVideoFileName(id, mimeType);
  const filePath = getVideoFilePath(fileName);
  await writeFile(filePath, bytes);
  return {
    mimeType,
    fileName,
    sizeBytes: bytes.byteLength,
  };
}

async function deleteVideoFile(fileName: string) {
  const safeFileName = path.basename(fileName);
  if (!safeFileName) return;
  const filePath = getVideoFilePath(safeFileName);
  try {
    await unlink(filePath);
  } catch {
    // best effort cleanup
  }
}

export async function saveProcessResult(id: string, payload: ProcessPayload) {
  await ensureStoreDir();
  const filePath = getProcessFilePath(id);
  const persistedPayload: PersistedProcessPayload = {
    ...payload,
    trace: payload.trace ? compactTraceForStorage(payload.trace) : null,
  };
  await writeFile(filePath, JSON.stringify(persistedPayload), "utf8");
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
    raw === "ui.copy" ||
    raw === "ui.paste" ||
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
  const input = normalizeDetails(details, 30);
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
      ariaLabel: normalizeNullableText(input.ariaLabel, 240),
      hrefPath: normalizeNullableText(input.hrefPath, 500),
      textSnippet: normalizeNullableText(input.textSnippet, 240),
      isContentEditable: normalizeBoolean(input.isContentEditable),
      targetFingerprint: normalizeNullableText(input.targetFingerprint, 120),
      areaSource,
    };
  }

  if (type === "ui.keydown") {
    return {
      code: normalizeNullableText(input.code),
      keyClass: normalizeKeyClass(input.keyClass),
      ctrlKey: normalizeBoolean(input.ctrlKey),
      altKey: normalizeBoolean(input.altKey),
      shiftKey: normalizeBoolean(input.shiftKey),
      metaKey: normalizeBoolean(input.metaKey),
      sensitive: normalizeBoolean(input.sensitive),
      areaSource,
    };
  }

  if (type === "ui.input") {
    return {
      inputType: normalizeNullableText(input.inputType),
      valueLength: normalizeFiniteNumber(input.valueLength),
      textValue: normalizeNullableText(input.textValue, 240),
      sensitive: normalizeBoolean(input.sensitive),
      areaSource,
    };
  }

  if (type === "ui.change") {
    return {
      valueLength: normalizeFiniteNumber(input.valueLength),
      sensitive: normalizeBoolean(input.sensitive),
      areaSource,
    };
  }

  if (type === "ui.copy") {
    return {
      copiedText: normalizeNullableText(input.copiedText, 240),
      areaSource,
    };
  }

  if (type === "ui.paste") {
    return {
      pastedText: normalizeNullableText(input.pastedText, 240),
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
      trigger === "history" || trigger === "hashchange" || trigger === "tab-update"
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
    kind === "switch_tab" ||
    kind === "copy" ||
    kind === "paste"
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
  if (trigger === "history" || trigger === "hashchange" || trigger === "tab-update") {
    return trigger;
  }
  return "load";
}

function normalizeCompactActionType(value: unknown): CompactActionType | null {
  const type = normalizeText(value, "").toLowerCase();
  if (type === "page.navigation" || type === "tab.activated" || type === "tab.updated" || type === "ui.click" || type === "ui.input" || type === "ui.copy" || type === "ui.paste") {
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

    if (event.type === "tab.updated") {
      const updatedUrl = event.details.changedUrl || event.url;
      kept.push({
        t,
        type: "tab.updated",
        tabId,
        urlRef: toUrlRef(updatedUrl),
      });
      keptEventCount += 1;
      continue;
    }

    if (event.type === "ui.keydown") {
      kept.push({
        t,
        type: "keyboard.keydown",
        tabId,
        urlRef: toUrlRef(event.url),
      });
      keptEventCount += 1;
      continue;
    }

    if (event.type === "ui.input") {
      const textValue = normalizeNullableText(
        typeof event.details.textValue === "string" ? event.details.textValue : null,
        240
      );
      if (textValue) {
        kept.push({
          t,
          type: "ui.input",
          tabId,
          urlRef: toUrlRef(event.url),
          label: normalizeNullableText(event.label, 240) || undefined,
          selector: normalizeNullableText(event.selector, 500) || undefined,
          textValue,
        });
        keptEventCount += 1;
      }
      continue;
    }

    if (event.type === "ui.copy") {
      const copiedText = normalizeNullableText(
        typeof event.details.copiedText === "string" ? event.details.copiedText : null,
        240
      );
      kept.push({
        t,
        type: "ui.copy",
        tabId,
        urlRef: toUrlRef(event.url),
        copiedText: copiedText || undefined,
      });
      keptEventCount += 1;
      continue;
    }

    if (event.type === "ui.paste") {
      const pastedText = normalizeNullableText(
        typeof event.details.pastedText === "string" ? event.details.pastedText : null,
        240
      );
      kept.push({
        t,
        type: "ui.paste",
        tabId,
        urlRef: toUrlRef(event.url),
        pastedText: pastedText || undefined,
      });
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

    const label = normalizeNullableText(event.label, 240);
    if (label) action.label = label;

    const button = normalizeFiniteNumber(event.details.button);
    if (button !== null) action.button = Math.trunc(button);

    const x = normalizeFiniteNumber(event.details.x);
    if (x !== null) action.x = Math.trunc(x);

    const y = normalizeFiniteNumber(event.details.y);
    if (y !== null) action.y = Math.trunc(y);

    const textSnippet = normalizeNullableText(event.details.textSnippet, 240);
    if (textSnippet) action.textSnippet = textSnippet;

    const ariaLabel = normalizeNullableText(event.details.ariaLabel, 240);
    if (ariaLabel) action.ariaLabel = ariaLabel;

    const tagName = normalizeNullableText(event.details.tagName, 40);
    if (tagName) action.tagName = tagName;

    const role = normalizeNullableText(event.details.role, 80);
    if (role) action.role = role;

    if (event.details.isButton) action.isButton = true;
    if (event.details.isLink) action.isLink = true;

    const hrefPath = normalizeNullableText(event.details.hrefPath, 500);
    if (hrefPath) action.hrefPath = hrefPath;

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
    stats: {
      inputEventCount: trace.rawEvents.length,
      keptEventCount,
      storedActionCount: kept.length,
      dedupedClickCount,
    },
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
    const selector = (type === "ui.click" || type === "ui.input") ? normalizeNullableText(entry.selector, 500) : null;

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

    if (type === "tab.updated") {
      rawEvents.push({
        eventId,
        sessionId: options.sessionId,
        type: "tab.updated",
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
          status: "complete",
          changedUrl: url,
          source: null,
          contextConfidence: null,
        },
      });
      continue;
    }

    if (type === "ui.click") {
      const entryAriaLabel = normalizeNullableText(entry.ariaLabel, 240);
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
        label: normalizeNullableText(entry.label, 240),
        details: {
          button: normalizeFiniteNumber(entry.button),
          x: normalizeFiniteNumber(entry.x),
          y: normalizeFiniteNumber(entry.y),
          role: normalizeNullableText(entry.role, 80),
          isButton: Boolean(entry.isButton),
          isLink: Boolean(entry.isLink),
          tagName: normalizeNullableText(entry.tagName, 40),
          inputType: null,
          testId: null,
          nameAttr: null,
          hasAriaLabel: Boolean(entryAriaLabel),
          ariaLabel: entryAriaLabel,
          hrefPath: normalizeNullableText(entry.hrefPath, 500),
          textSnippet: normalizeNullableText(entry.textSnippet, 240),
          isContentEditable: false,
          targetFingerprint: null,
        },
      });
      continue;
    }

    if (type === "ui.input") {
      rawEvents.push({
        eventId,
        sessionId: options.sessionId,
        type: "ui.input",
        timestamp,
        elapsedMs,
        tabId,
        url,
        pageTitle: null,
        area: "unknown",
        target: null,
        selector: normalizeNullableText(entry.selector, 500),
        label: normalizeNullableText(entry.label, 240),
        details: {
          inputType: null,
          valueLength: null,
          textValue: normalizeNullableText(entry.textValue, 240),
          sensitive: false,
        },
      });
      continue;
    }

    if (type === "ui.copy") {
      rawEvents.push({
        eventId,
        sessionId: options.sessionId,
        type: "ui.copy",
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
          copiedText: normalizeNullableText(entry.copiedText, 240),
        },
      });
      continue;
    }

    if (type === "ui.paste") {
      rawEvents.push({
        eventId,
        sessionId: options.sessionId,
        type: "ui.paste",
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
          pastedText: normalizeNullableText(entry.pastedText, 240),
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
      selector: null,
      label: null,
      details: {
        code: null,
        keyClass: "unknown",
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
        sensitive: false,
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

  return {
    version: "2.0",
    sessionId,
    startedAt,
    completedAt,
    rawEvents,
    semanticActions,
    stats: buildTraceStats(rawEvents),
  };
}

export function activitiesFromRawEvents(rawEvents: TraceEvent[]): ProcessActivity[] {
  const activities: ProcessActivity[] = [];

  for (const event of rawEvents) {
    if (activities.length >= MAX_ACTIVITY_COUNT) break;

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
  return { mimeType, fileName: path.basename(fileName), sizeBytes };
}

export async function getProcessResult(id: string) {
  const filePath = getProcessFilePath(id);
  try {
    const content = await readFile(filePath, "utf8");
    const parsed = JSON.parse(content) as Partial<ProcessPayload>;

    const sourceTabIdRaw = normalizeFiniteNumber(parsed.sourceTabId);
    const sourceTabId = sourceTabIdRaw === null ? null : Math.trunc(sourceTabIdRaw);
    const traceRecord = isRecord(parsed.trace) ? (parsed.trace as unknown as Record<string, unknown>) : null;
    const traceWasCompact = Boolean(
      traceRecord && Array.isArray(traceRecord.actions) && isRecord(traceRecord.urlTable)
    );

    const startedAtInput = normalizeIsoTimestamp(parsed.startedAt, new Date(0).toISOString());
    const completedAtInput = normalizeIsoTimestamp(parsed.completedAt, startedAtInput);
    const note = normalizeText(parsed.note, "");
    let migratedLegacyVideo = false;
    let video = normalizeVideoRef(parsed.video);
    if (!video && isRecord(parsed.video)) {
      const videoRecord = parsed.video as unknown as Record<string, unknown>;
      const mimeType = normalizeText(videoRecord.mimeType, "");
      const legacyBase64Raw = videoRecord["base64"];
      const legacyBase64 = typeof legacyBase64Raw === "string" ? legacyBase64Raw.trim() : "";
      if (mimeType && legacyBase64) {
        const bytes = Buffer.from(legacyBase64, "base64");
        if (bytes.byteLength > 0) {
          video = await writeProcessVideoFile(id, { mimeType, bytes });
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

    const normalizedPayload = {
      sourceTabId,
      startedAt,
      completedAt,
      note,
      video,
      activities,
      trace: trace ?? null,
    } satisfies ProcessPayload;
    const migratedLegacyTrace = Boolean(trace && !traceWasCompact);
    if (migratedLegacyVideo || migratedLegacyTrace) {
      await saveProcessResult(id, normalizedPayload);
    }
    return normalizedPayload;
  } catch {
    return null;
  }
}

export async function saveProcessVideo(id: string, video: ProcessVideoInput | null) {
  const current = await getProcessResult(id);
  if (!current) return false;
  if (!video) {
    if (current.video?.fileName) {
      await deleteVideoFile(current.video.fileName);
    }
    await saveProcessResult(id, { ...current, video: null });
    return true;
  }
  const nextVideo = await writeProcessVideoFile(id, {
    mimeType: video.mimeType,
    bytes: video.bytes,
  });
  if (current.video?.fileName && current.video.fileName !== nextVideo.fileName) {
    await deleteVideoFile(current.video.fileName);
  }
  await saveProcessResult(id, { ...current, video: nextVideo });
  return true;
}

export async function getProcessVideoData(id: string) {
  const payload = await getProcessResult(id);
  if (!payload?.video) return null;
  const filePath = getVideoFilePath(payload.video.fileName);
  try {
    const bytes = await readFile(filePath);
    return {
      mimeType: payload.video.mimeType || "video/webm",
      bytes,
    };
  } catch {
    return null;
  }
}

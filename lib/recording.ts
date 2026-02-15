/**
 * Pure recording utility functions — no chrome.* API dependencies.
 * Extracted from chrome-extension/record.js for reuse in the web app.
 */

export type RawEvent = {
  eventId?: string;
  sessionId?: string;
  type: string;
  timestamp: string;
  elapsedMs: number;
  tabId?: number;
  url?: string | null;
  pageTitle?: string | null;
  area?: string;
  target?: string | null;
  selector?: string | null;
  label?: string | null;
  details?: Record<string, unknown>;
};

export type TraceV2 = {
  version: "2.0";
  sessionId: string;
  startedAt: string;
  completedAt: string;
  rawEvents: RawEvent[];
  semanticActions: unknown[];
  stats: TraceStats;
};

export type TraceStats = {
  tabCount: number;
  eventCount: number;
  navigationCount: number;
  keyboardCount: number;
  domSummaryCount: number;
};

export type LegacyActivity = {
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
  details: Record<string, unknown>;
};

export function getBestMimeType(): string {
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];

  for (const mimeType of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mimeType)) {
      return mimeType;
    }
  }

  return "video/webm";
}

function normalizePrimitive(value: unknown): string | number | boolean | null {
  if (typeof value === "string") return value.slice(0, 240);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean" || value === null) return value;
  return null;
}

export function sanitizeDetails(details: unknown): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  if (!details || typeof details !== "object") return safe;

  for (const [key, value] of Object.entries(details as Record<string, unknown>)) {
    if (Object.keys(safe).length >= 30) break;
    safe[key] = normalizePrimitive(value);
  }

  return safe;
}

export function buildTraceStats(rawEvents: RawEvent[]): TraceStats {
  const uniqueTabs = new Set<number>();
  let navigationCount = 0;
  let keyboardCount = 0;
  let domSummaryCount = 0;

  for (const event of rawEvents) {
    if (typeof event.tabId === "number") uniqueTabs.add(event.tabId);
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

function mapRawToLegacyAction(event: RawEvent): string {
  if (event.type === "ui.click") {
    const details = event.details as Record<string, unknown> | undefined;
    if (details?.isButton) return "click button";
    if (details?.isLink) return "click link";
    return "click";
  }
  if (event.type === "ui.keydown") return "keyboard input";
  if (event.type === "ui.input") return "text input";
  if (event.type === "ui.change") return "field change";
  if (event.type === "ui.submit") return "submit form";
  if (event.type === "page.navigation") return "page navigation";
  if (event.type === "page.visibility") return "page visibility";
  if (event.type === "page.dom_summary") return "page dom summary";
  if (event.type === "tab.activated") return "tab activated";
  if (event.type === "tab.updated") return "tab updated";

  return "activity";
}

export function toLegacyActivities(rawEvents: RawEvent[]): LegacyActivity[] {
  return rawEvents.slice(0, 5000).map((event) => ({
    type: typeof event.type === "string" ? event.type : "unknown",
    action: mapRawToLegacyAction(event),
    timestamp: typeof event.timestamp === "string" ? event.timestamp : new Date(0).toISOString(),
    elapsedMs: typeof event.elapsedMs === "number" ? event.elapsedMs : null,
    area: typeof event.area === "string" ? event.area : "unknown",
    target: typeof event.target === "string" && event.target ? event.target : "unknown",
    label: typeof event.label === "string" ? event.label : null,
    selector: typeof event.selector === "string" ? event.selector : null,
    url: typeof event.url === "string" ? event.url : null,
    pageTitle: typeof event.pageTitle === "string" ? event.pageTitle : null,
    details: sanitizeDetails(event.details),
  }));
}

export function buildTrace(
  rawEvents: RawEvent[],
  sessionId: string,
  startedAt: string,
  completedAt: string,
): TraceV2 {
  return {
    version: "2.0",
    sessionId,
    startedAt,
    completedAt,
    rawEvents,
    semanticActions: [],
    stats: buildTraceStats(rawEvents),
  };
}

export function createSessionId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

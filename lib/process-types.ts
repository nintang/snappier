/**
 * Shared types for process data that can be used in both server and client code.
 * This file contains no Node.js imports and is safe to use in client components.
 */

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
    hrefPath?: string | null;
    textSnippet?: string | null;
    isContentEditable?: boolean;
    targetFingerprint?: string | null;
    selectorHint?: string | null;
    areaSource?: EventAreaSource;
  };
};

export type UiKeyEvent = TraceEventCommon & {
  type: "ui.keydown";
  details: {
    code: string | null;
    key?: string | null;
    keyClass: KeyClass;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
    sensitive: boolean;
    selectorHint?: string | null;
    areaSource?: EventAreaSource;
  };
};

export type UiInputEvent = TraceEventCommon & {
  type: "ui.input";
  details: {
    inputType: string | null;
    valueLength: number | null;
    value?: string | null;
    selectionStart?: number | null;
    selectionEnd?: number | null;
    sensitive: boolean;
    selectorHint?: string | null;
    areaSource?: EventAreaSource;
  };
};

export type UiChangeEvent = TraceEventCommon & {
  type: "ui.change";
  details: {
    valueLength: number | null;
    value?: string | null;
    selectionStart?: number | null;
    selectionEnd?: number | null;
    sensitive: boolean;
    selectorHint?: string | null;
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
    trigger: "history" | "hashchange" | "load" | "tab-update" | "initial_snapshot";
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

export type DeterministicStep =
  | { stepId: string; type: "tab.ensure"; tabId: number; initialUrl?: string | null }
  | { stepId: string; type: "tab.activate"; tabId: number }
  | { stepId: string; type: "goto"; tabId: number; url: string }
  | { stepId: string; type: "click"; tabId: number; selector: string; opensTabId?: number | null }
  | { stepId: string; type: "fill"; tabId: number; selector: string; value: string }
  | { stepId: string; type: "press"; tabId: number; key: string; selector?: string | null }
  | { stepId: string; type: "submit"; tabId: number; selector?: string | null };

export type DeterministicPlan = {
  version: "1.0";
  generatedAt: string;
  tabIds: number[];
  steps: DeterministicStep[];
  unavailableReason?: string | null;
};

export type SessionTraceV2 = {
  version: "2.0";
  sessionId: string;
  startedAt: string;
  completedAt: string;
  rawEvents: TraceEvent[];
  semanticActions: SemanticAction[];
  deterministicPlan?: DeterministicPlan | null;
  stats: SessionTraceStats;
  videoOffsetMs?: number;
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

export type AiWorkflowStep = {
  kind: string;
  title: string;
  description: string;
  startMs?: number;
  endMs?: number;
  confidence?: number;
  pageUrl?: string;
  intent?: string;
  uiAction?: string;
  target?: string;
  evidence?: string;
};

export type ProcessAnalysisStatus =
  | "idle"
  | "queued"
  | "uploading"
  | "processing"
  | "generating"
  | "completed"
  | "failed"
  | "not_available";

export type ProcessAnalysisState = {
  status: ProcessAnalysisStatus;
  progress: number;
  message: string | null;
  error: string | null;
  model: string | null;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  attempt: number;
};

export type TranscriptSegment = {
  startMs: number;
  endMs: number;
  text: string;
};

export type Transcript = {
  fullText: string;
  segments: TranscriptSegment[];
};

export type ProcessPayload = {
  sourceTabId: number | null;
  startedAt: string;
  completedAt: string;
  note: string;
  video: ProcessVideo | null;
  activities: ProcessActivity[];
  trace: SessionTraceV2 | null;
  aiSteps: AiWorkflowStep[] | null;
  analysis: ProcessAnalysisState;
  transcript?: Transcript;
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

export type ProcessAnalysisPatch = Partial<Omit<ProcessAnalysisState, "updatedAt">> & {
  updatedAt?: string;
};

const ANALYSIS_RUNNING_STATUSES = new Set<ProcessAnalysisStatus>([
  "queued",
  "uploading",
  "processing",
  "generating",
]);

export function isRunningAnalysisStatus(status: ProcessAnalysisStatus) {
  return ANALYSIS_RUNNING_STATUSES.has(status);
}

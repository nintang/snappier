import type {
  AiWorkflowStep,
  ProcessActivity,
  ProcessPayload,
  SemanticAction,
  SemanticActionKind,
} from "@/lib/process-types";

export type WorkflowStep = {
  id: string;
  kind: string;
  description: string;
  enabled: boolean;
  startMs: number;
  endMs: number;
  source: "ai" | "semantic" | "activity" | "generated";
  title?: string;
  confidence?: number;
  pageUrl?: string;
  intent?: string;
  uiAction?: string;
  target?: string;
  evidence?: string;
};

type DeterministicPlanStep = NonNullable<
  NonNullable<NonNullable<ProcessPayload["trace"]>["deterministicPlan"]>["steps"]
>[number];

export type RecordingTimestamp = {
  id: string;
  seconds: number;
  startMs: number;
  endMs: number;
  timeLabel: string;
  label: string;
};

export type DetectedTool = {
  id: string;
  name: string;
  category: string;
  description: string;
  icon: string;
  logo: string;
};

const SEMANTIC_KIND_LABELS: Record<SemanticActionKind, string> = {
  navigate: "Navigate",
  click_button: "Click",
  click_link: "Open Link",
  form_edit: "Type",
  form_submit: "Submit",
  search: "Search",
  open_menu: "Open Menu",
  switch_tab: "Switch Tab",
  unknown: "Action",
};


function toPositiveNumber(value: unknown, fallback = 0) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.trunc(value));
}

function cleanText(input: string | null | undefined, fallback: string, maxLength = 120) {
  if (!input) return fallback;
  const normalized = input.trim();
  if (!normalized) return fallback;
  return normalized.slice(0, maxLength);
}

function normalizeKindLabel(kind: SemanticActionKind) {
  return SEMANTIC_KIND_LABELS[kind] ?? "Action";
}

function parseTimestampToMs(timestamp: string) {
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? ms : 0;
}

function summarizeActivity(activity: ProcessActivity) {
  if (activity.label) return cleanText(activity.label, "Recorded action", 180);
  if (activity.target && activity.target !== "unknown") {
    return cleanText(activity.target, "Recorded action", 180);
  }
  if (activity.action) return cleanText(activity.action, "Recorded action", 180);
  return "Recorded action";
}

function toStepFromSemantic(action: SemanticAction, index: number): WorkflowStep {
  const startMs = toPositiveNumber(action.startMs);
  const endMs = toPositiveNumber(action.endMs, startMs);
  const kind = normalizeKindLabel(action.kind);
  const description = cleanText(action.description, `${kind} interaction`, 220);

  return {
    id: action.actionId || `semantic-${index + 1}`,
    kind,
    description,
    enabled: true,
    startMs,
    endMs: Math.max(startMs, endMs),
    source: "semantic",
  };
}

function toStepFromActivity(
  activity: ProcessActivity,
  index: number,
  startedAtMs: number
): WorkflowStep {
  const eventTimestamp = parseTimestampToMs(activity.timestamp);
  const fallbackElapsed = Math.max(0, eventTimestamp - startedAtMs);
  const startMs =
    typeof activity.elapsedMs === "number" && Number.isFinite(activity.elapsedMs)
      ? Math.max(0, Math.trunc(activity.elapsedMs))
      : fallbackElapsed;
  const normalizedType = cleanText(activity.type, "activity")
    .replace(/^ui\./, "")
    .replace(/^page\./, "")
    .replace(/^tab\./, "");
  const kind = normalizedType
    .split(".")
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(" ");

  return {
    id: `activity-${index + 1}`,
    kind: kind || "Action",
    description: summarizeActivity(activity),
    enabled: true,
    startMs,
    endMs: startMs,
    source: "activity",
  };
}

function toStepFromAi(step: AiWorkflowStep, index: number): WorkflowStep {
  const fallbackStart = index * 1000;
  const startMs =
    typeof step.startMs === "number" && Number.isFinite(step.startMs)
      ? Math.max(0, Math.trunc(step.startMs))
      : fallbackStart;
  const rawEndMs =
    typeof step.endMs === "number" && Number.isFinite(step.endMs)
      ? Math.max(0, Math.trunc(step.endMs))
      : startMs + 1000;

  return {
    id: `ai-${index + 1}`,
    kind: step.kind || "Action",
    description: step.description || step.title,
    enabled: true,
    startMs,
    endMs: Math.max(startMs, rawEndMs),
    source: "ai",
    title: step.title,
    confidence: step.confidence,
    pageUrl: step.pageUrl,
    intent: step.intent,
    uiAction: step.uiAction,
    target: step.target,
    evidence: step.evidence,
  };
}

function toGeneratedKind(step: DeterministicPlanStep) {
  switch (step.type) {
    case "tab.ensure":
    case "tab.activate":
      return "Tab";
    case "goto":
      return "Navigate";
    case "click":
      return "Click";
    case "fill":
      return "Type";
    case "press":
      return "Press";
    case "submit":
      return "Submit";
    default:
      return "Action";
  }
}

function toGeneratedDescription(step: DeterministicPlanStep) {
  switch (step.type) {
    case "tab.ensure":
      return step.initialUrl
        ? `Ensure tab ${step.tabId} starts at ${cleanText(step.initialUrl, "the initial URL", 140)}`
        : `Ensure tab ${step.tabId} exists`;
    case "tab.activate":
      return `Activate tab ${step.tabId}`;
    case "goto":
      return `Navigate tab ${step.tabId} to ${cleanText(step.url, "the destination URL", 160)}`;
    case "click":
      return `Click ${cleanText(step.selector, "target element", 180)} in tab ${step.tabId}`;
    case "fill":
      return `Set ${cleanText(step.selector, "input field", 140)} to "${cleanText(step.value, "", 80)}"`;
    case "press":
      return step.selector
        ? `Press ${cleanText(step.key, "key", 40)} on ${cleanText(step.selector, "target field", 160)}`
        : `Press ${cleanText(step.key, "key", 40)} in tab ${step.tabId}`;
    case "submit":
      return step.selector
        ? `Submit form at ${cleanText(step.selector, "target form", 160)}`
        : `Submit form in tab ${step.tabId}`;
    default:
      return "Generated workflow step";
  }
}

function toStepFromGenerated(step: DeterministicPlanStep, index: number): WorkflowStep {
  const startMs = index * 1000;
  return {
    id: step.stepId || `generated-${index + 1}`,
    kind: toGeneratedKind(step),
    description: toGeneratedDescription(step),
    enabled: true,
    startMs,
    endMs: startMs + 1000,
    source: "generated",
  };
}

export function buildWorkflowSteps(payload: ProcessPayload, maxSteps = 1000): WorkflowStep[] {
  const aiSteps = payload.aiSteps;
  if (aiSteps && aiSteps.length > 0) {
    return aiSteps.slice(0, maxSteps).map(toStepFromAi);
  }

  const semanticActions = payload.trace?.semanticActions ?? [];
  if (semanticActions.length > 0) {
    return semanticActions.slice(0, maxSteps).map(toStepFromSemantic);
  }

  const startedAtMs = parseTimestampToMs(payload.startedAt);
  return payload.activities
    .filter((a) => !(a.type === "page.navigation" && a.details?.trigger === "initial_snapshot"))
    .slice(0, maxSteps)
    .map((activity, index) => {
      return toStepFromActivity(activity, index, startedAtMs);
    });
}

export function buildGeneratedWorkflowSteps(payload: ProcessPayload, maxSteps = 1000): WorkflowStep[] {
  const generatedSteps = payload.trace?.deterministicPlan?.steps ?? [];
  if (generatedSteps.length === 0) return [];
  return generatedSteps.slice(0, maxSteps).map(toStepFromGenerated);
}

export function formatClockTime(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatDuration(startedAt: string, completedAt: string) {
  const startMs = parseTimestampToMs(startedAt);
  const endMs = parseTimestampToMs(completedAt);
  const totalSeconds = Math.max(0, Math.round((endMs - startMs) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`;
  }
  return `${minutes}m ${seconds}s`;
}

export function formatRelativeTime(timestamp: string, now = new Date()) {
  const targetMs = Date.parse(timestamp);
  if (!Number.isFinite(targetMs)) return "recently";

  const diffMs = targetMs - now.getTime();
  const diffSeconds = Math.round(diffMs / 1000);
  const absSeconds = Math.abs(diffSeconds);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

  if (absSeconds < 60) return rtf.format(diffSeconds, "second");
  const diffMinutes = Math.round(diffSeconds / 60);
  if (Math.abs(diffMinutes) < 60) return rtf.format(diffMinutes, "minute");
  const diffHours = Math.round(diffMinutes / 60);
  if (Math.abs(diffHours) < 24) return rtf.format(diffHours, "hour");
  const diffDays = Math.round(diffHours / 24);
  return rtf.format(diffDays, "day");
}

export function getActionCount(payload: ProcessPayload) {
  return payload.trace?.semanticActions.length ?? payload.activities.length;
}

function safeHostFromUrl(url: string | null | undefined) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function collectProcessUrls(payload: ProcessPayload) {
  const urls = new Set<string>();

  for (const step of payload.aiSteps ?? []) {
    if (step.pageUrl) urls.add(step.pageUrl);
  }

  for (const action of payload.trace?.semanticActions ?? []) {
    if (action.url) urls.add(action.url);
  }

  for (const event of payload.trace?.rawEvents ?? []) {
    if (event.url) urls.add(event.url);
    if (event.type === "page.navigation") {
      if (event.details.toUrl) urls.add(event.details.toUrl);
      if (event.details.fromUrl) urls.add(event.details.fromUrl);
    }
  }

  for (const activity of payload.activities) {
    if (activity.url) urls.add(activity.url);
  }

  return Array.from(urls);
}

export function inferSourceLabel(payload: ProcessPayload) {
  const host = safeHostFromUrl(collectProcessUrls(payload)[0]);
  if (!host) return "browser";
  return host.replace(/^www\./, "");
}

export function inferWorkflowName(payload: ProcessPayload, fallback = "Recorded workflow") {
  const firstAi = payload.aiSteps?.find((step) => step.title?.trim());
  if (firstAi?.title) {
    return cleanText(firstAi.title, fallback, 56);
  }

  const firstSemantic = payload.trace?.semanticActions.find((action) => action.description?.trim());
  if (firstSemantic?.description) {
    return cleanText(firstSemantic.description, fallback, 56);
  }

  const source = inferSourceLabel(payload);
  if (source !== "browser") {
    return `${source} workflow`;
  }

  if (payload.note && payload.note !== "Browser recording completed") {
    return cleanText(payload.note, fallback, 56);
  }

  return fallback;
}

/** Steps from AI (Gemini) or generated are already video-relative; trace-based steps need offset applied. */
function toVideoRelativeMs(step: WorkflowStep, rawMs: number, offset: number): number {
  const isVideoRelative = step.source === "ai" || step.source === "generated";
  return isVideoRelative ? Math.max(0, rawMs) : Math.max(0, rawMs - offset);
}

export function buildRecordingTimestamps(
  steps: WorkflowStep[],
  maxEntries = 12,
  videoOffsetMs = 0
): RecordingTimestamp[] {
  const offset = Number.isFinite(videoOffsetMs) ? Math.max(0, videoOffsetMs) : 0;
  const limited = steps.slice(0, maxEntries);
  return limited.map((step, index) => {
    const startMs = toVideoRelativeMs(step, Math.trunc(step.startMs), offset);
    const nextStep = limited[index + 1];
    const nextStartMs =
      nextStep && Number.isFinite(nextStep.startMs)
        ? toVideoRelativeMs(nextStep, Math.trunc(nextStep.startMs), offset)
        : null;
    const rawEndMs = Math.trunc(step.endMs);
    const endMs = nextStartMs !== null ? Math.max(startMs + 1, nextStartMs) : Math.max(startMs + 1, toVideoRelativeMs(step, rawEndMs, offset));
    const seconds = Math.floor(startMs / 1000);
    return {
      id: step.id,
      seconds,
      startMs,
      endMs,
      timeLabel: formatClockTime(seconds),
      label: step.description,
    };
  });
}

export function findActiveTimestampId(
  timestamps: RecordingTimestamp[],
  currentMs: number
): string | null {
  if (!timestamps.length) return null;
  const targetMs = Number.isFinite(currentMs) ? currentMs : 0;
  let activeId: string | null = null;

  for (let i = 0; i < timestamps.length; i += 1) {
    const item = timestamps[i];
    const next = timestamps[i + 1];
    const startMs = Number.isFinite(item.startMs) ? item.startMs : 0;
    const nextStartMs = next && Number.isFinite(next.startMs) ? next.startMs : Number.POSITIVE_INFINITY;

    if (targetMs < startMs) {
      break;
    }
    if (targetMs >= startMs && targetMs < nextStartMs) {
      activeId = item.id;
    }
  }

  if (activeId) return activeId;
  const last = timestamps[timestamps.length - 1];
  if (targetMs >= last.startMs) return last.id;
  return null;
}

function buildToolSearchBlob(payload: ProcessPayload) {
  const parts: string[] = [];

  parts.push(...collectProcessUrls(payload));
  for (const step of payload.aiSteps ?? []) {
    if (step.title) parts.push(step.title);
    if (step.description) parts.push(step.description);
    if (step.intent) parts.push(step.intent);
    if (step.uiAction) parts.push(step.uiAction);
    if (step.target) parts.push(step.target);
    if (step.evidence) parts.push(step.evidence);
    if (step.pageUrl) parts.push(step.pageUrl);
  }
  for (const action of payload.trace?.semanticActions ?? []) {
    parts.push(action.description);
    if (action.url) parts.push(action.url);
  }

  for (const activity of payload.activities) {
    if (activity.url) parts.push(activity.url);
    if (activity.target) parts.push(activity.target);
    if (activity.label) parts.push(activity.label);
    if (activity.action) parts.push(activity.action);
  }

  return parts.join(" ");
}

function toToolIdFromHost(host: string) {
  const normalized = host.replace(/^www\./, "").toLowerCase();
  return `site-${normalized.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}

export type ToolkitPatternEntry = {
  slug: string;
  name: string;
  category: string;
  description: string;
  logo: string;
  patterns: RegExp[];
};

export function detectToolsFromProcess(
  payload: ProcessPayload,
  toolkits: ToolkitPatternEntry[],
  maxTools = 6,
): DetectedTool[] {
  const blob = buildToolSearchBlob(payload);
  const detected: DetectedTool[] = [];

  for (const toolkit of toolkits) {
    if (toolkit.patterns.some((pattern: RegExp) => pattern.test(blob))) {
      detected.push({
        id: toolkit.slug,
        name: toolkit.name,
        category: toolkit.category,
        description: toolkit.description,
        icon: "",
        logo: toolkit.logo,
      });
    }
  }

  if (detected.length > 0) {
    return detected.slice(0, maxTools);
  }

  const hostTools: DetectedTool[] = [];
  const seenHosts = new Set<string>();

  for (const url of collectProcessUrls(payload)) {
    const host = safeHostFromUrl(url);
    if (!host || seenHosts.has(host)) continue;
    seenHosts.add(host);
    hostTools.push({
      id: toToolIdFromHost(host),
      name: host.replace(/^www\./, ""),
      category: "Web",
      description: `Interact with ${host.replace(/^www\./, "")}.`,
      icon: "🌐",
      logo: "",
    });
    if (hostTools.length >= maxTools) break;
  }

  return hostTools;
}

export function getConnectionStorageKey(userId: string) {
  return `snappier.connections.user.${userId}`;
}

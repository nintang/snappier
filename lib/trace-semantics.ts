import type { SemanticAction, SemanticActionKind, TraceEvent } from "@/lib/process-store";

const GROUP_WINDOW_MS = 1500;
const MAX_DESCRIPTION_LENGTH = 280;
const VISIBILITY_CORRELATION_WINDOW_MS = 400;

function normalizeText(value: string | null | undefined) {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, MAX_DESCRIPTION_LENGTH) : null;
}

function toPathname(urlValue: string | null | undefined) {
  if (!urlValue) return null;
  try {
    const url = new URL(urlValue);
    return `${url.pathname}${url.search}`;
  } catch {
    return urlValue;
  }
}

const SEARCH_ENGINE_PATTERNS: { host: RegExp; param: string; name: string }[] = [
  { host: /(?:^|\.)google\.[a-z.]+$/i, param: "q", name: "Google" },
  { host: /(?:^|\.)bing\.com$/i, param: "q", name: "Bing" },
  { host: /(?:^|\.)duckduckgo\.com$/i, param: "q", name: "DuckDuckGo" },
  { host: /(?:^|\.)yahoo\.com$/i, param: "p", name: "Yahoo" },
];

function extractSearchQuery(urlValue: string | null | undefined): { query: string; engine: string } | null {
  if (!urlValue) return null;
  try {
    const url = new URL(urlValue);
    for (const pattern of SEARCH_ENGINE_PATTERNS) {
      if (pattern.host.test(url.hostname) && url.pathname.startsWith("/search")) {
        const query = url.searchParams.get(pattern.param);
        if (query && query.trim()) {
          return { query: query.trim(), engine: pattern.name };
        }
      }
    }
  } catch {
    // ignore invalid URLs
  }
  return null;
}

function clampConfidence(value: number) {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

function isGenericLabel(value: string | null) {
  if (!value) return true;
  const normalized = value.toLowerCase();
  return (
    normalized === "div" ||
    normalized === "span" ||
    normalized === "section" ||
    normalized === "unknown"
  );
}

function preprocessEvents(events: TraceEvent[]): TraceEvent[] {
  const lastDomSummaryByTab = new Map<number, { domSignature: string; interactiveCount: number }>();
  const filtered: TraceEvent[] = [];

  for (const event of events) {
    if (event.type !== "page.dom_summary") {
      filtered.push(event);
      continue;
    }

    const domSignature =
      typeof event.details.domSignature === "string" && event.details.domSignature
        ? event.details.domSignature
        : "unknown";
    const interactiveCount =
      typeof event.details.interactiveCount === "number" ? event.details.interactiveCount : -1;
    const previous = lastDomSummaryByTab.get(event.tabId);

    if (
      previous &&
      previous.domSignature === domSignature &&
      previous.interactiveCount === interactiveCount
    ) {
      continue;
    }

    lastDomSummaryByTab.set(event.tabId, { domSignature, interactiveCount });
    filtered.push(event);
  }

  return filtered;
}

function createAction(params: {
  index: number;
  kind: SemanticActionKind;
  startMs: number;
  endMs: number;
  tabId: number;
  description: string;
  confidence: number;
  confidenceReason?: string;
  url: string | null;
  area: string;
  evidenceEventIds: string[];
  context?: {
    targetFingerprint?: string;
    pagePath?: string;
  };
}): SemanticAction {
  return {
    actionId: `action-${params.index}`,
    kind: params.kind,
    startMs: params.startMs,
    endMs: params.endMs,
    tabId: params.tabId,
    description: params.description,
    confidence: clampConfidence(params.confidence),
    confidenceReason: params.confidenceReason,
    url: params.url,
    area: params.area,
    evidenceEventIds: params.evidenceEventIds,
    context: params.context,
  };
}

type EditBuffer = {
  startMs: number;
  endMs: number;
  tabId: number;
  area: string;
  url: string | null;
  label: string | null;
  selector: string | null;
  textValue: string | null;
  evidenceEventIds: string[];
};

function flushEditBuffer(actions: SemanticAction[], buffer: EditBuffer, actionIndex: number) {
  const normalizedLabel = normalizeText(buffer.label);
  const probe = `${normalizedLabel || ""} ${buffer.selector || ""} ${buffer.url || ""}`.toLowerCase();
  const isSearch = probe.includes("search") || probe.includes("query") || probe.includes("find");
  const kind: SemanticActionKind = isSearch ? "search" : "form_edit";
  const fieldName = normalizedLabel ? `"${normalizedLabel}"` : "a field";
  const textPart = buffer.textValue ? ` with text "${buffer.textValue}"` : "";
  const description = isSearch
    ? `Typed${textPart ? ` "${buffer.textValue}"` : ""} in search input ${fieldName} in ${buffer.area}`
    : `Typed${textPart} in ${fieldName} in ${buffer.area}`;
  const confidence = buffer.textValue ? 0.92 : normalizedLabel ? 0.84 : 0.7;
  const confidenceReason = buffer.textValue
    ? "Observed field edit with captured text content."
    : isSearch
      ? "Detected search-like input from label/selector context."
      : normalizedLabel
        ? "Observed grouped field edits with a readable label."
        : "Observed grouped field edits without a stable label.";

  actions.push(
    createAction({
      index: actionIndex,
      kind,
      startMs: buffer.startMs,
      endMs: buffer.endMs,
      tabId: buffer.tabId,
      description,
      confidence,
      confidenceReason,
      url: buffer.url,
      area: buffer.area,
      evidenceEventIds: buffer.evidenceEventIds,
      context: {
        pagePath: toPathname(buffer.url) || undefined,
      },
    })
  );
}

function isEditEvent(event: TraceEvent) {
  return event.type === "ui.keydown" || event.type === "ui.input" || event.type === "ui.change";
}

function getVisibilityHintForSwitch(sortedEvents: TraceEvent[], event: TraceEvent, previousTabId: number | null) {
  const correlated = sortedEvents.find(
    (candidate): candidate is Extract<TraceEvent, { type: "page.visibility" }> => {
      if (candidate.type !== "page.visibility") return false;
      if (Math.abs(candidate.elapsedMs - event.elapsedMs) > VISIBILITY_CORRELATION_WINDOW_MS) return false;
      if (candidate.tabId === event.tabId) return true;
      if (previousTabId !== null && candidate.tabId === previousTabId) return true;
      return false;
    }
  );

  if (!correlated) return null;
  return correlated.details.visibility === "hidden" ? "hidden" : "visible";
}

function classifyClick(event: Extract<TraceEvent, { type: "ui.click" }>) {
  const role = String(event.details.role || "").toLowerCase();
  const label = normalizeText(event.label);
  const tagName = String(event.details.tagName || "").toLowerCase();
  const hrefPath = normalizeText(event.details.hrefPath);
  const testId = normalizeText(event.details.testId);
  const textSnippet = normalizeText(event.details.textSnippet);
  const targetFingerprint = normalizeText(event.details.targetFingerprint);

  let kind: SemanticActionKind = "unknown";
  let confidence = 0.52;

  const positiveSignals: string[] = [];
  const penalties: string[] = [];

  if (Boolean(event.details.isButton) || role === "button" || tagName === "button") {
    kind = "click_button";
    confidence = 0.74;
    positiveSignals.push("button signal from role/tag metadata");
  }

  if (Boolean(event.details.isLink) || role === "link" || tagName === "a" || Boolean(hrefPath)) {
    if (kind !== "click_button") {
      kind = "click_link";
      confidence = 0.76;
    }
    positiveSignals.push("link signal from href/role metadata");
  }

  const menuProbe = `${label || ""} ${event.selector || ""} ${textSnippet || ""}`.toLowerCase();
  if (menuProbe.includes("menu")) {
    kind = "open_menu";
    confidence = Math.max(confidence, 0.8);
    positiveSignals.push("menu keyword in label/selector/text");
  }

  if (label && !isGenericLabel(label)) {
    confidence += 0.09;
    positiveSignals.push("readable click label");
  }

  if (testId) {
    confidence += 0.08;
    positiveSignals.push("stable test id");
  }

  if (hrefPath) {
    confidence += 0.1;
    positiveSignals.push("href path available");
  }

  if (targetFingerprint) {
    confidence += 0.03;
    positiveSignals.push("stable target fingerprint");
  }

  const genericTarget =
    (tagName === "div" || tagName === "span" || tagName === "section" || !tagName) &&
    !label &&
    !testId &&
    !hrefPath &&
    !Boolean(event.details.isButton) &&
    !Boolean(event.details.isLink);

  if (genericTarget) {
    confidence -= 0.22;
    penalties.push("generic non-interactive target");
  }

  if (kind === "unknown") {
    penalties.push("no strong role/tag/link metadata");
  }

  const phrase =
    kind === "click_button"
      ? "Clicked button"
      : kind === "click_link"
        ? "Clicked link"
        : kind === "open_menu"
          ? "Opened menu"
          : "Clicked element";
  const ariaLabel = normalizeText(event.details.ariaLabel);
  const bestLabel = label && !isGenericLabel(label) ? label : ariaLabel || textSnippet || label;
  const description = bestLabel ? `${phrase} "${bestLabel}" in ${event.area}` : `${phrase} in ${event.area}`;

  const reasonParts = [
    ...(positiveSignals.length > 0 ? [`Signals: ${positiveSignals.join(", ")}.`] : []),
    ...(penalties.length > 0 ? [`Limits: ${penalties.join(", ")}.`] : []),
  ];

  return {
    kind,
    confidence: clampConfidence(confidence),
    description,
    confidenceReason:
      reasonParts.length > 0
        ? reasonParts.join(" ")
        : "Default click classification from baseline metadata.",
    context: {
      targetFingerprint: targetFingerprint || undefined,
      pagePath: toPathname(event.url) || undefined,
    },
  };
}

export function deriveSemanticActions(rawEvents: TraceEvent[]): SemanticAction[] {
  const sorted = preprocessEvents(
    [...rawEvents].sort((a, b) => {
      if (a.elapsedMs !== b.elapsedMs) return a.elapsedMs - b.elapsedMs;
      return Date.parse(a.timestamp) - Date.parse(b.timestamp);
    })
  );

  const actions: SemanticAction[] = [];
  let actionIndex = 0;
  let editBuffer: EditBuffer | null = null;

  for (const event of sorted) {
    const eventUrl = normalizeText(event.url);
    const eventArea = event.area || "unknown";

    if (isEditEvent(event)) {
      const shouldStartNewBuffer =
        !editBuffer ||
        editBuffer.tabId !== event.tabId ||
        Math.abs(event.elapsedMs - editBuffer.endMs) > GROUP_WINDOW_MS ||
        editBuffer.selector !== event.selector;

      if (shouldStartNewBuffer) {
        if (editBuffer) {
          flushEditBuffer(actions, editBuffer, actionIndex++);
        }
        const inputTextValue = event.type === "ui.input" && event.details.textValue
          ? event.details.textValue
          : null;
        editBuffer = {
          startMs: event.elapsedMs,
          endMs: event.elapsedMs,
          tabId: event.tabId,
          area: eventArea,
          url: eventUrl,
          label: event.label,
          selector: event.selector,
          textValue: inputTextValue,
          evidenceEventIds: [event.eventId],
        };
      } else if (editBuffer) {
        editBuffer.endMs = event.elapsedMs;
        editBuffer.evidenceEventIds.push(event.eventId);
        if (event.type === "ui.input" && event.details.textValue) {
          editBuffer.textValue = event.details.textValue;
        }
      }

      continue;
    }

    if (editBuffer) {
      flushEditBuffer(actions, editBuffer, actionIndex++);
      editBuffer = null;
    }

    if (event.type === "page.navigation" || event.type === "tab.updated") {
      const toPath = toPathname(eventUrl);
      const searchHit = extractSearchQuery(eventUrl);
      const kind: SemanticActionKind = searchHit ? "search" : "navigate";
      const description = searchHit
        ? `Searched "${searchHit.query}" on ${searchHit.engine}`
        : toPath
          ? `Navigated to ${toPath}`
          : "Navigated to a new page";
      const confidence = searchHit ? 0.95 : event.type === "page.navigation" ? 0.95 : 0.88;
      const confidenceReason = searchHit
        ? `Search query extracted from ${searchHit.engine} URL.`
        : event.type === "page.navigation"
          ? "Direct page.navigation signal from instrumentation."
          : "Page load detected via tab.updated signal.";
      actions.push(
        createAction({
          index: actionIndex++,
          kind,
          startMs: event.elapsedMs,
          endMs: event.elapsedMs,
          tabId: event.tabId,
          description,
          confidence,
          confidenceReason,
          url: eventUrl,
          area: eventArea,
          evidenceEventIds: [event.eventId],
          context: {
            pagePath: toPath || undefined,
          },
        })
      );
      continue;
    }

    if (event.type === "tab.activated") {
      const previousTabId =
        typeof event.details.previousTabId === "number" ? event.details.previousTabId : null;
      const visibilityHint = getVisibilityHintForSwitch(sorted, event, previousTabId);

      const description =
        previousTabId !== null && Number.isFinite(previousTabId)
          ? `Switched tab from ${previousTabId} to ${event.tabId}`
          : `Switched to tab ${event.tabId}`;
      const confidence = visibilityHint ? 0.92 : 0.84;
      const confidenceReason = visibilityHint
        ? `tab.activated event corroborated by nearby page.visibility=${visibilityHint}.`
        : "Direct tab.activated signal without nearby visibility corroboration.";

      actions.push(
        createAction({
          index: actionIndex++,
          kind: "switch_tab",
          startMs: event.elapsedMs,
          endMs: event.elapsedMs,
          tabId: event.tabId,
          description,
          confidence,
          confidenceReason,
          url: eventUrl,
          area: eventArea,
          evidenceEventIds: [event.eventId],
          context: {
            pagePath: toPathname(eventUrl) || undefined,
          },
        })
      );
      continue;
    }

    if (event.type === "ui.submit") {
      const label = normalizeText(event.label);
      const description = label
        ? `Submitted form "${label}" in ${eventArea}`
        : `Submitted form in ${eventArea}`;
      actions.push(
        createAction({
          index: actionIndex++,
          kind: "form_submit",
          startMs: event.elapsedMs,
          endMs: event.elapsedMs,
          tabId: event.tabId,
          description,
          confidence: label ? 0.9 : 0.78,
          confidenceReason: label
            ? "Observed ui.submit event with identified form label."
            : "Observed ui.submit event without form label.",
          url: eventUrl,
          area: eventArea,
          evidenceEventIds: [event.eventId],
          context: {
            pagePath: toPathname(eventUrl) || undefined,
          },
        })
      );
      continue;
    }

    if (event.type === "ui.copy") {
      const copiedText = normalizeText(event.details.copiedText);
      const description = copiedText
        ? `Copied "${copiedText}" in ${eventArea}`
        : `Copied text in ${eventArea}`;
      actions.push(
        createAction({
          index: actionIndex++,
          kind: "copy",
          startMs: event.elapsedMs,
          endMs: event.elapsedMs,
          tabId: event.tabId,
          description,
          confidence: copiedText ? 0.95 : 0.8,
          confidenceReason: copiedText
            ? "Clipboard copy event with captured text content."
            : "Clipboard copy event without text content.",
          url: eventUrl,
          area: eventArea,
          evidenceEventIds: [event.eventId],
          context: {
            pagePath: toPathname(eventUrl) || undefined,
          },
        })
      );
      continue;
    }

    if (event.type === "ui.paste") {
      const pastedText = normalizeText(event.details.pastedText);
      const description = pastedText
        ? `Pasted "${pastedText}" in ${eventArea}`
        : `Pasted text in ${eventArea}`;
      actions.push(
        createAction({
          index: actionIndex++,
          kind: "paste",
          startMs: event.elapsedMs,
          endMs: event.elapsedMs,
          tabId: event.tabId,
          description,
          confidence: pastedText ? 0.95 : 0.8,
          confidenceReason: pastedText
            ? "Clipboard paste event with captured text content."
            : "Clipboard paste event without text content.",
          url: eventUrl,
          area: eventArea,
          evidenceEventIds: [event.eventId],
          context: {
            pagePath: toPathname(eventUrl) || undefined,
          },
        })
      );
      continue;
    }

    if (event.type === "ui.click") {
      const clickDecision = classifyClick(event);
      actions.push(
        createAction({
          index: actionIndex++,
          kind: clickDecision.kind,
          startMs: event.elapsedMs,
          endMs: event.elapsedMs,
          tabId: event.tabId,
          description: clickDecision.description,
          confidence: clickDecision.confidence,
          confidenceReason: clickDecision.confidenceReason,
          url: eventUrl,
          area: eventArea,
          evidenceEventIds: [event.eventId],
          context: clickDecision.context,
        })
      );
      continue;
    }
  }

  if (editBuffer) {
    flushEditBuffer(actions, editBuffer, actionIndex++);
  }

  return actions;
}

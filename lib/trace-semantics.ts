import type { SemanticAction, SemanticActionKind, TraceEvent } from "@/lib/process-store";

const GROUP_WINDOW_MS = 1500;
const MAX_DESCRIPTION_LENGTH = 280;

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

function clampConfidence(value: number) {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

function createAction(params: {
  index: number;
  kind: SemanticActionKind;
  startMs: number;
  endMs: number;
  tabId: number;
  description: string;
  confidence: number;
  url: string | null;
  area: string;
  evidenceEventIds: string[];
}): SemanticAction {
  return {
    actionId: `action-${params.index}`,
    kind: params.kind,
    startMs: params.startMs,
    endMs: params.endMs,
    tabId: params.tabId,
    description: params.description,
    confidence: clampConfidence(params.confidence),
    url: params.url,
    area: params.area,
    evidenceEventIds: params.evidenceEventIds,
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
  evidenceEventIds: string[];
};

function flushEditBuffer(
  actions: SemanticAction[],
  buffer: EditBuffer,
  actionIndex: number
) {
  const normalizedLabel = normalizeText(buffer.label);
  const probe = `${normalizedLabel || ""} ${buffer.selector || ""} ${buffer.url || ""}`.toLowerCase();
  const isSearch = probe.includes("search") || probe.includes("query") || probe.includes("find");
  const kind: SemanticActionKind = isSearch ? "search" : "form_edit";
  const fieldName = normalizedLabel ? `"${normalizedLabel}"` : "a field";
  const description = isSearch
    ? `Edited search input ${fieldName} in ${buffer.area}`
    : `Edited ${fieldName} in ${buffer.area}`;

  actions.push(
    createAction({
      index: actionIndex,
      kind,
      startMs: buffer.startMs,
      endMs: buffer.endMs,
      tabId: buffer.tabId,
      description,
      confidence: normalizedLabel ? 0.84 : 0.7,
      url: buffer.url,
      area: buffer.area,
      evidenceEventIds: buffer.evidenceEventIds,
    })
  );
}

function isEditEvent(event: TraceEvent) {
  return event.type === "ui.keydown" || event.type === "ui.input" || event.type === "ui.change";
}

export function deriveSemanticActions(rawEvents: TraceEvent[]): SemanticAction[] {
  const sorted = [...rawEvents].sort((a, b) => {
    if (a.elapsedMs !== b.elapsedMs) return a.elapsedMs - b.elapsedMs;
    return Date.parse(a.timestamp) - Date.parse(b.timestamp);
  });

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
        editBuffer = {
          startMs: event.elapsedMs,
          endMs: event.elapsedMs,
          tabId: event.tabId,
          area: eventArea,
          url: eventUrl,
          label: event.label,
          selector: event.selector,
          evidenceEventIds: [event.eventId],
        };
      } else if (editBuffer) {
        editBuffer.endMs = event.elapsedMs;
        editBuffer.evidenceEventIds.push(event.eventId);
      }

      continue;
    }

    if (editBuffer) {
      flushEditBuffer(actions, editBuffer, actionIndex++);
      editBuffer = null;
    }

    if (event.type === "page.navigation") {
      const toPath = toPathname(eventUrl);
      const description = toPath ? `Navigated to ${toPath}` : "Navigated to a new page";
      actions.push(
        createAction({
          index: actionIndex++,
          kind: "navigate",
          startMs: event.elapsedMs,
          endMs: event.elapsedMs,
          tabId: event.tabId,
          description,
          confidence: 0.95,
          url: eventUrl,
          area: eventArea,
          evidenceEventIds: [event.eventId],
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
          url: eventUrl,
          area: eventArea,
          evidenceEventIds: [event.eventId],
        })
      );
      continue;
    }

    if (event.type === "ui.click") {
      const role = String(event.details.role || "").toLowerCase();
      const label = normalizeText(event.label);
      let kind: SemanticActionKind = "unknown";
      let confidence = 0.65;

      if (Boolean(event.details.isButton) || role === "button") {
        const menuProbe = `${label || ""} ${event.selector || ""}`.toLowerCase();
        if (menuProbe.includes("menu")) {
          kind = "open_menu";
          confidence = label ? 0.88 : 0.72;
        } else {
          kind = "click_button";
          confidence = label ? 0.87 : 0.7;
        }
      } else if (Boolean(event.details.isLink) || role === "link") {
        kind = "click_link";
        confidence = label ? 0.86 : 0.68;
      }

      const phrase =
        kind === "click_button"
          ? "Clicked button"
          : kind === "click_link"
            ? "Clicked link"
            : kind === "open_menu"
              ? "Opened menu"
              : "Clicked element";
      const description = label ? `${phrase} "${label}" in ${eventArea}` : `${phrase} in ${eventArea}`;

      actions.push(
        createAction({
          index: actionIndex++,
          kind,
          startMs: event.elapsedMs,
          endMs: event.elapsedMs,
          tabId: event.tabId,
          description,
          confidence,
          url: eventUrl,
          area: eventArea,
          evidenceEventIds: [event.eventId],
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

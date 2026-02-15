import type { TraceEvent } from "@/lib/process-store";

const INPUT_GROUP_WINDOW_MS = 1200;
const CLICK_TAB_CORRELATION_WINDOW_MS = 2500;
const MAX_INPUT_VALUE_LENGTH = 4000;

function isReplayableUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  return /^https?:\/\//i.test(trimmed);
}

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

type FillBuffer = {
  tabId: number;
  selector: string;
  value: string;
  lastMs: number;
};

type RecentClick = {
  stepIndex: number;
  tabId: number;
  elapsedMs: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeText(value: unknown, maxLength = 500): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

function normalizeInteger(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.trunc(value);
}

function elapsedFromEvent(event: TraceEvent): number {
  if (typeof event.elapsedMs === "number" && Number.isFinite(event.elapsedMs)) {
    return Math.max(0, Math.trunc(event.elapsedMs));
  }
  const parsed = Date.parse(event.timestamp);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function selectorFromEvent(event: TraceEvent): string | null {
  const selectorHint =
    isRecord(event.details) && "selectorHint" in event.details
      ? normalizeText(event.details.selectorHint, 500)
      : null;
  return selectorHint || normalizeText(event.selector, 500);
}

function inputValueFromEvent(event: TraceEvent): string | null {
  if (!isRecord(event.details) || !("value" in event.details)) return null;
  const normalized = normalizeText(event.details.value, MAX_INPUT_VALUE_LENGTH);
  return normalized;
}

function keyFromEvent(event: Extract<TraceEvent, { type: "ui.keydown" }>): string | null {
  if (!isRecord(event.details)) return null;
  const normalized =
    normalizeText(event.details.key, 120) ||
    normalizeText(event.details.code, 120) ||
    null;
  return normalized;
}

function shouldEmitPress(event: Extract<TraceEvent, { type: "ui.keydown" }>, key: string | null): boolean {
  if (!key) return false;
  if (!isRecord(event.details)) return true;

  const withModifier = Boolean(event.details.ctrlKey || event.details.metaKey || event.details.altKey);
  if (withModifier) return true;

  const keyClass = normalizeText(event.details.keyClass, 40);
  if (keyClass && keyClass !== "char") return true;

  return (
    key === "Enter" ||
    key === "Tab" ||
    key === "Escape" ||
    key === "Backspace" ||
    key === "Delete"
  );
}

function makeStepId(index: number) {
  return `dstep-${index + 1}`;
}

function isActionableEvent(event: TraceEvent): boolean {
  return (
    event.type === "tab.activated" ||
    event.type === "page.navigation" ||
    event.type === "ui.click" ||
    event.type === "ui.input" ||
    event.type === "ui.change" ||
    event.type === "ui.keydown" ||
    event.type === "ui.submit"
  );
}

export function buildDeterministicPlan(rawEvents: TraceEvent[]): DeterministicPlan {
  const sorted = [...rawEvents].sort((a, b) => {
    const aElapsed = elapsedFromEvent(a);
    const bElapsed = elapsedFromEvent(b);
    if (aElapsed !== bElapsed) return aElapsed - bElapsed;
    return Date.parse(a.timestamp) - Date.parse(b.timestamp);
  });

  // Detect tabs that have character keydowns but no ui.input/ui.change events.
  // These are "keyboard-only" contexts (e.g. Google Docs about:blank iframe)
  // where typed characters must be emitted as press steps.
  const tabsWithInput = new Set<number>();
  const tabsWithCharKeys = new Set<number>();
  for (const event of sorted) {
    if (!Number.isFinite(event.tabId)) continue;
    const tabId = Math.trunc(event.tabId);
    if (event.type === "ui.input" || event.type === "ui.change") tabsWithInput.add(tabId);
    if (event.type === "ui.keydown" && isRecord(event.details)) {
      const kc = normalizeText(event.details.keyClass, 40);
      if (kc === "char") tabsWithCharKeys.add(tabId);
    }
  }
  const keyboardOnlyTabs = new Set<number>();
  for (const tabId of tabsWithCharKeys) {
    if (!tabsWithInput.has(tabId)) keyboardOnlyTabs.add(tabId);
  }

  const steps: DeterministicStep[] = [];
  const knownTabs = new Set<number>();
  const lastGotoUrlByTab = new Map<number, string>();
  let activeTabId: number | null = null;
  let fillBuffer: FillBuffer | null = null;
  const missingSignals = new Set<string>();
  const recentClicks: RecentClick[] = [];

  const ensureTabState = (tabId: number, initialUrl?: string | null) => {
    if (!knownTabs.has(tabId)) {
      knownTabs.add(tabId);
      const cleanUrl = normalizeText(initialUrl, 2000);
      const replayable = isReplayableUrl(cleanUrl) ? cleanUrl : null;
      steps.push({
        stepId: makeStepId(steps.length),
        type: "tab.ensure",
        tabId,
        initialUrl: replayable,
      });
      if (replayable) lastGotoUrlByTab.set(tabId, replayable);
    }

    if (activeTabId === null) {
      activeTabId = tabId;
      return;
    }

    if (activeTabId !== tabId) {
      steps.push({
        stepId: makeStepId(steps.length),
        type: "tab.activate",
        tabId,
      });
      activeTabId = tabId;
    }
  };

  const flushFillBuffer = () => {
    if (!fillBuffer) return;
    steps.push({
      stepId: makeStepId(steps.length),
      type: "fill",
      tabId: fillBuffer.tabId,
      selector: fillBuffer.selector,
      value: fillBuffer.value,
    });
    fillBuffer = null;
  };

  for (const event of sorted) {
    if (!Number.isFinite(event.tabId)) continue;
    const tabId = Math.trunc(event.tabId);
    const elapsedMs = elapsedFromEvent(event);

    if (event.type !== "ui.input" && event.type !== "ui.change") {
      flushFillBuffer();
    }

    if (event.type === "tab.activated") {
      ensureTabState(tabId, event.url);

      const previousTabId = isRecord(event.details)
        ? normalizeInteger(event.details.previousTabId)
        : null;
      const candidate = [...recentClicks]
        .reverse()
        .find((click) => {
          if (elapsedMs - click.elapsedMs > CLICK_TAB_CORRELATION_WINDOW_MS) return false;
          if (previousTabId !== null) return click.tabId === previousTabId;
          return click.tabId !== tabId;
        });

      if (candidate) {
        const clickStep = steps[candidate.stepIndex];
        if (clickStep && clickStep.type === "click") {
          clickStep.opensTabId = tabId;
        }
      }
      continue;
    }

    if (!isActionableEvent(event)) continue;
    ensureTabState(tabId, event.url);

    if (event.type === "page.navigation") {
      // Skip initial tab snapshots — these are pre-existing tabs captured at
      // recording start, not real user navigations.
      if (isRecord(event.details) && event.details.trigger === "initial_snapshot") continue;
      const toUrl = isRecord(event.details) ? normalizeText(event.details.toUrl, 2000) : null;
      const gotoUrl = toUrl || normalizeText(event.url, 2000);
      if (!gotoUrl) {
        missingSignals.add("Navigation event missing destination URL.");
        continue;
      }
      if (!isReplayableUrl(gotoUrl)) continue;
      // Skip redundant goto if tab already navigated to this URL
      // (e.g., initial load events that match the tab.ensure URL)
      if (lastGotoUrlByTab.get(tabId) === gotoUrl) continue;
      lastGotoUrlByTab.set(tabId, gotoUrl);
      steps.push({
        stepId: makeStepId(steps.length),
        type: "goto",
        tabId,
        url: gotoUrl,
      });
      continue;
    }

    if (event.type === "ui.click") {
      const selector = selectorFromEvent(event);
      if (!selector) {
        missingSignals.add("Click event missing selector.");
        continue;
      }
      const clickStep: DeterministicStep = {
        stepId: makeStepId(steps.length),
        type: "click",
        tabId,
        selector,
      };
      steps.push(clickStep);
      recentClicks.push({ stepIndex: steps.length - 1, tabId, elapsedMs });
      continue;
    }

    if (event.type === "ui.input" || event.type === "ui.change") {
      const selector = selectorFromEvent(event);
      const value = inputValueFromEvent(event);
      if (!selector) {
        missingSignals.add("Input/change event missing selector.");
        continue;
      }
      if (value === null) {
        missingSignals.add("Input/change event missing value.");
        continue;
      }

      if (
        fillBuffer &&
        fillBuffer.tabId === tabId &&
        fillBuffer.selector === selector &&
        elapsedMs - fillBuffer.lastMs <= INPUT_GROUP_WINDOW_MS
      ) {
        fillBuffer.value = value;
        fillBuffer.lastMs = elapsedMs;
        continue;
      }

      flushFillBuffer();
      fillBuffer = { tabId, selector, value, lastMs: elapsedMs };
      continue;
    }

    if (event.type === "ui.keydown") {
      const key = keyFromEvent(event);
      const emitAsPress = shouldEmitPress(event, key) || (key && keyboardOnlyTabs.has(tabId));
      if (!emitAsPress) continue;
      if (!key) {
        missingSignals.add("Keydown event missing normalized key.");
        continue;
      }

      steps.push({
        stepId: makeStepId(steps.length),
        type: "press",
        tabId,
        key,
        selector: selectorFromEvent(event),
      });
      continue;
    }

    if (event.type === "ui.submit") {
      steps.push({
        stepId: makeStepId(steps.length),
        type: "submit",
        tabId,
        selector: selectorFromEvent(event),
      });
    }
  }

  flushFillBuffer();

  let unavailableReason: string | null = null;
  if (steps.length === 0) {
    unavailableReason = "No deterministic steps could be derived from this recording.";
  } else if (missingSignals.size > 0) {
    unavailableReason = Array.from(missingSignals).join(" ");
  }

  return {
    version: "1.0",
    generatedAt: new Date().toISOString(),
    tabIds: Array.from(knownTabs.values()),
    steps,
    unavailableReason,
  };
}

function normalizeStepId(value: unknown, fallback: string) {
  return normalizeText(value, 160) || fallback;
}

function normalizeTabId(value: unknown): number | null {
  const n = normalizeInteger(value);
  if (n === null) return null;
  return n;
}

function normalizeStep(value: unknown, index: number): DeterministicStep | null {
  if (!isRecord(value)) return null;

  const stepId = normalizeStepId(value.stepId, makeStepId(index));
  const type = normalizeText(value.type, 80);
  const tabId = normalizeTabId(value.tabId);
  if (!type || tabId === null) return null;

  if (type === "tab.ensure") {
    return {
      stepId,
      type,
      tabId,
      initialUrl: normalizeText(value.initialUrl, 2000),
    };
  }

  if (type === "tab.activate") {
    return { stepId, type, tabId };
  }

  if (type === "goto") {
    const url = normalizeText(value.url, 2000);
    if (!url) return null;
    return { stepId, type, tabId, url };
  }

  if (type === "click") {
    const selector = normalizeText(value.selector, 500);
    if (!selector) return null;
    return {
      stepId,
      type,
      tabId,
      selector,
      opensTabId: normalizeTabId(value.opensTabId),
    };
  }

  if (type === "fill") {
    const selector = normalizeText(value.selector, 500);
    const val = normalizeText(value.value, MAX_INPUT_VALUE_LENGTH);
    if (!selector || val === null) return null;
    return { stepId, type, tabId, selector, value: val };
  }

  if (type === "press") {
    const key = normalizeText(value.key, 120);
    if (!key) return null;
    return {
      stepId,
      type,
      tabId,
      key,
      selector: normalizeText(value.selector, 500),
    };
  }

  if (type === "submit") {
    return {
      stepId,
      type,
      tabId,
      selector: normalizeText(value.selector, 500),
    };
  }

  return null;
}

export function normalizeDeterministicPlan(input: unknown): DeterministicPlan | null {
  if (!isRecord(input)) return null;
  const version = normalizeText(input.version, 20);
  if (version !== "1.0") return null;

  const stepsInput = Array.isArray(input.steps) ? input.steps : [];
  const steps: DeterministicStep[] = [];
  for (let i = 0; i < stepsInput.length; i += 1) {
    const step = normalizeStep(stepsInput[i], i);
    if (!step) continue;
    steps.push(step);
  }

  const tabIds = Array.from(
    new Set(
      (Array.isArray(input.tabIds) ? input.tabIds : [])
        .map((tabId) => normalizeTabId(tabId))
        .filter((tabId): tabId is number => tabId !== null)
    )
  );

  return {
    version: "1.0",
    generatedAt: normalizeText(input.generatedAt, 120) || new Date().toISOString(),
    tabIds,
    steps,
    unavailableReason: normalizeText(input.unavailableReason, 1000),
  };
}

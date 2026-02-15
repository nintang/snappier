const SUPPORTED_PROTOCOLS = new Set(["http:", "https:"]);
const EVENT_RECORDER_FLUSH = "TREEHACKS_EVENT_RECORDER_FLUSH";
const APP_ORIGIN_CANDIDATES = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:3002",
];
let cachedAppOrigin = APP_ORIGIN_CANDIDATES[0];

// ── Event capture state ──────────────────────────────────────────────
let isEventCaptureRunning = false;
let currentCaptureSessionId = null;
let trackedTabIds = new Set();
let activeTabListener = null;
let updatedTabListener = null;
let sessionMetaEvents = [];
let sessionMetaEventSeq = 0;
let sessionStartedAtMs = 0;
const sessionBufferedEvents = new Map();
const sessionBufferedEventIds = new Map();

// ── Helpers ──────────────────────────────────────────────────────────

function createSessionId() {
  return self.crypto?.randomUUID
    ? self.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizePrimitive(value) {
  if (typeof value === "string") return value.slice(0, 240);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean" || value === null) return value;
  return null;
}

function sanitizeDetails(details) {
  const safe = {};
  if (!details || typeof details !== "object") return safe;
  for (const [key, value] of Object.entries(details)) {
    if (Object.keys(safe).length >= 30) break;
    safe[key] = normalizePrimitive(value);
  }
  return safe;
}

function isCapturableTab(tab) {
  if (!tab || typeof tab.id !== "number" || !tab.url) return false;
  try {
    const parsed = new URL(tab.url);
    return SUPPORTED_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

function createMetaEvent(type, tabId, tab, details) {
  const now = Date.now();
  const elapsedMs = sessionStartedAtMs > 0 ? Math.max(0, now - sessionStartedAtMs) : 0;
  const area = type === "tab.activated" || type === "tab.updated" ? "navigation" : "unknown";
  const enrichedDetails = {
    source: "browser_meta",
    contextConfidence: area === "navigation" ? 0.86 : 0.5,
    ...(details && typeof details === "object" ? details : {}),
  };

  return {
    eventId: `${currentCaptureSessionId || "session"}:meta:${sessionMetaEventSeq++}`,
    sessionId: currentCaptureSessionId || "session",
    type,
    timestamp: new Date(now).toISOString(),
    elapsedMs,
    tabId: Number.isFinite(tabId) ? Math.trunc(tabId) : -1,
    url: typeof tab?.url === "string" ? tab.url : null,
    pageTitle: typeof tab?.title === "string" && tab.title.trim() ? tab.title.slice(0, 240) : null,
    area,
    target: null,
    selector: null,
    label: null,
    details: sanitizeDetails(enrichedDetails),
  };
}

function appendMetaEvent(type, tabId, tab, details) {
  sessionMetaEvents.push(createMetaEvent(type, tabId, tab, details));
}

function appendBufferedEvents(sessionId, events) {
  if (typeof sessionId !== "string" || !sessionId || !Array.isArray(events) || events.length === 0) {
    return 0;
  }

  const buffered = sessionBufferedEvents.get(sessionId) ?? [];
  const seenIds = sessionBufferedEventIds.get(sessionId) ?? new Set();
  let appended = 0;

  for (const event of events) {
    if (!event || typeof event !== "object") continue;

    const eventId =
      typeof event.eventId === "string" && event.eventId.trim()
        ? event.eventId
        : `${sessionId}:fallback:${buffered.length + appended}`;

    if (seenIds.has(eventId)) continue;
    seenIds.add(eventId);
    buffered.push(event);
    appended += 1;
  }

  sessionBufferedEvents.set(sessionId, buffered);
  sessionBufferedEventIds.set(sessionId, seenIds);
  return appended;
}

function isLocalhostOrigin(origin) {
  if (typeof origin !== "string" || !origin) return false;
  try {
    const parsed = new URL(origin);
    return parsed.hostname === "localhost" && parsed.protocol === "http:";
  } catch {
    return false;
  }
}

async function canReachAppOrigin(origin) {
  if (!isLocalhostOrigin(origin)) return false;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1000);
    const response = await fetch(`${origin}/api/process?limit=1`, {
      method: "GET",
      signal: controller.signal,
    });
    clearTimeout(timeout);
    return response.ok;
  } catch {
    return false;
  }
}

function setCachedAppOrigin(origin) {
  if (isLocalhostOrigin(origin)) {
    cachedAppOrigin = origin;
  }
}

async function resolveAppOrigin() {
  if (await canReachAppOrigin(cachedAppOrigin)) {
    return cachedAppOrigin;
  }

  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab?.url) continue;
    try {
      const origin = new URL(tab.url).origin;
      if (!isLocalhostOrigin(origin)) continue;
      if (await canReachAppOrigin(origin)) {
        setCachedAppOrigin(origin);
        return origin;
      }
    } catch {
      // ignore malformed tab URLs
    }
  }

  for (const origin of APP_ORIGIN_CANDIDATES) {
    if (await canReachAppOrigin(origin)) {
      setCachedAppOrigin(origin);
      return origin;
    }
  }

  return APP_ORIGIN_CANDIDATES[0];
}

// ── Content script injection ─────────────────────────────────────────

async function startCaptureInAllFrames(tabId, sessionStartedAt, sessionId, tabUrl) {
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: (startedAtArg, sessionIdArg, tabIdArg, tabUrlArg) => {
      const control = window.__treeHacksEventRecorderControl;
      if (!control || typeof control.start !== "function") return { ok: false };
      return control.start(startedAtArg, sessionIdArg, tabIdArg, tabUrlArg);
    },
    args: [sessionStartedAt, sessionId, tabId, tabUrl],
  });
  return Array.isArray(results) && results.some((result) => Boolean(result?.result?.ok));
}

async function stopCaptureInAllFrames(tabId, sessionId) {
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: (sessionIdArg) => {
      const control = window.__treeHacksEventRecorderControl;
      if (!control || typeof control.stop !== "function") return { ok: false, events: [] };
      return control.stop(sessionIdArg);
    },
    args: [sessionId],
  });
  if (!Array.isArray(results)) return [];
  return results.flatMap((result) =>
    result && result.result && Array.isArray(result.result.events) ? result.result.events : []
  );
}

async function ensureTabCaptureStarted(tabId, sessionStartedAt, sessionId) {
  if (!Number.isFinite(tabId) || tabId <= 0) return false;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!isCapturableTab(tab)) return false;

    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ["content-recorder.js"],
    });

    const started = await startCaptureInAllFrames(
      tabId,
      sessionStartedAt,
      sessionId,
      typeof tab.url === "string" ? tab.url : null
    );
    if (started) {
      trackedTabIds.add(tabId);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function detachActivityListeners() {
  if (activeTabListener) {
    chrome.tabs.onActivated.removeListener(activeTabListener);
    activeTabListener = null;
  }
  if (updatedTabListener) {
    chrome.tabs.onUpdated.removeListener(updatedTabListener);
    updatedTabListener = null;
  }
}

// ── Start / Stop event capture ───────────────────────────────────────

async function startWindowEventCapture(sessionStartedAt) {
  currentCaptureSessionId = createSessionId();
  trackedTabIds = new Set();
  sessionMetaEvents = [];
  sessionMetaEventSeq = 0;
  sessionBufferedEvents.set(currentCaptureSessionId, []);
  sessionBufferedEventIds.set(currentCaptureSessionId, new Set());
  sessionStartedAtMs = Number.isFinite(Date.parse(sessionStartedAt))
    ? Date.parse(sessionStartedAt)
    : Date.now();

  const tabs = await chrome.tabs.query({});
  const capturableTabs = tabs.filter(isCapturableTab);

  const startTasks = capturableTabs.map((tab) =>
    ensureTabCaptureStarted(tab.id, sessionStartedAt, currentCaptureSessionId)
  );

  const startedFlags = await Promise.all(startTasks);
  const startedCount = startedFlags.filter(Boolean).length;

  activeTabListener = async (activeInfo) => {
    if (!currentCaptureSessionId) return;
    try {
      const tab = await chrome.tabs.get(activeInfo.tabId);
      appendMetaEvent("tab.activated", activeInfo.tabId, tab, {
        windowId: activeInfo.windowId,
        previousTabId: activeInfo.previousTabId,
      });
      if (currentCaptureSessionId) {
        void ensureTabCaptureStarted(activeInfo.tabId, sessionStartedAt, currentCaptureSessionId);
      }
    } catch {
      // ignore tab read failures
    }
  };

  updatedTabListener = (tabId, changeInfo, tab) => {
    if (!currentCaptureSessionId) return;
    if (changeInfo.status !== "complete") return;
    if (!isCapturableTab(tab)) return;
    appendMetaEvent("tab.updated", tabId, tab, {
      status: changeInfo.status || null,
      changedUrl: typeof changeInfo.url === "string" ? changeInfo.url : null,
    });
    if (currentCaptureSessionId) {
      void ensureTabCaptureStarted(tabId, sessionStartedAt, currentCaptureSessionId);
    }
  };

  chrome.tabs.onActivated.addListener(activeTabListener);
  chrome.tabs.onUpdated.addListener(updatedTabListener);

  isEventCaptureRunning = true;
  const warning =
    startedCount > 0
      ? null
      : "No capturable browser tabs were available yet. Switch to an http(s) tab to begin activity tracking.";

  return {
    ok: true,
    warning,
    tabsTracked: startedCount,
    sessionId: currentCaptureSessionId,
  };
}

async function stopWindowEventCapture() {
  const sessionId = currentCaptureSessionId;

  if (!sessionId) {
    detachActivityListeners();
    trackedTabIds = new Set();
    return { sessionId: null, rawEvents: [] };
  }

  const tabIds = Array.from(trackedTabIds);
  const responseList = await Promise.all(
    tabIds.map(async (tabId) => {
      try {
        return await stopCaptureInAllFrames(tabId, sessionId);
      } catch {
        return [];
      }
    })
  );

  const flushedEvents = sessionBufferedEvents.get(sessionId) ?? [];
  const merged = [...sessionMetaEvents, ...flushedEvents, ...responseList.flat()];
  const deduped = [];
  const seenEventIds = new Set();
  for (const event of merged) {
    if (!event || typeof event !== "object") continue;
    const eventId =
      typeof event.eventId === "string" && event.eventId.trim()
        ? event.eventId
        : `${sessionId}:merged:${deduped.length}`;
    if (seenEventIds.has(eventId)) continue;
    seenEventIds.add(eventId);
    deduped.push(event);
  }

  const rawEvents = deduped.sort((a, b) => {
    const aTime = typeof a?.timestamp === "string" ? Date.parse(a.timestamp) : 0;
    const bTime = typeof b?.timestamp === "string" ? Date.parse(b.timestamp) : 0;
    if (aTime !== bTime) return aTime - bTime;
    const aElapsed = typeof a?.elapsedMs === "number" ? a.elapsedMs : 0;
    const bElapsed = typeof b?.elapsedMs === "number" ? b.elapsedMs : 0;
    return aElapsed - bElapsed;
  });

  detachActivityListeners();
  isEventCaptureRunning = false;
  currentCaptureSessionId = null;
  trackedTabIds = new Set();
  sessionMetaEvents = [];
  sessionMetaEventSeq = 0;
  sessionStartedAtMs = 0;
  sessionBufferedEvents.delete(sessionId);
  sessionBufferedEventIds.delete(sessionId);

  return { sessionId, rawEvents };
}

// ── Extension icon click: open /start ────────────────────────────────

chrome.action.onClicked.addListener(async (tab) => {
  const tabId = typeof tab.id === "number" ? tab.id : "";
  const extId = chrome.runtime.id;
  const appOrigin = await resolveAppOrigin();
  const url = `${appOrigin}/start?tabId=${tabId}&extId=${extId}`;
  await chrome.tabs.create({ url, active: true });
});

// ── Message bridge for web app ───────────────────────────────────────

chrome.runtime.onMessageExternal.addListener((request, sender, sendResponse) => {
  if (sender?.url) {
    try {
      setCachedAppOrigin(new URL(sender.url).origin);
    } catch {
      // ignore malformed sender URLs
    }
  }

  if (!request || typeof request.action !== "string") {
    sendResponse({ ok: false, error: "Invalid message" });
    return true;
  }

  if (request.action === "ping") {
    sendResponse({ ok: true });
    return true;
  }

  if (request.action === "startEventCapture") {
    const startedAt = request.startedAt || new Date().toISOString();
    startWindowEventCapture(startedAt).then(
      (result) => sendResponse(result),
      (err) => sendResponse({ ok: false, error: String(err) })
    );
    return true; // keep message channel open for async response
  }

  if (request.action === "stopEventCapture") {
    stopWindowEventCapture().then(
      (result) => sendResponse(result),
      (err) => sendResponse({ ok: false, error: String(err) })
    );
    return true;
  }

  sendResponse({ ok: false, error: `Unknown action: ${request.action}` });
  return true;
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;
  if (message.type !== EVENT_RECORDER_FLUSH) return false;

  const appended = appendBufferedEvents(message.sessionId, message.events);
  sendResponse({ ok: true, appended });
  return false;
});

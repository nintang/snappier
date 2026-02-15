const params = new URLSearchParams(window.location.search);
const sourceTabId = Number(params.get("tabId"));
const SUPPORTED_PROTOCOLS = new Set(["http:", "https:"]);
const APP_ORIGIN_CANDIDATES = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:3002",
];
const APP_ORIGIN_STORAGE_KEY = "snappier.appOrigin";

const statusEl = document.getElementById("status");
const indicatorEl = document.getElementById("indicator");
const startBtn = document.getElementById("start");
const stopBtn = document.getElementById("stop");

document.title = "\u200B";

let activeStream = null;
let mediaRecorder = null;
let recordedChunks = [];
let startedAt = null;
let videoOffsetMs = 0;
let isEventCaptureRunning = false;
let currentCaptureSessionId = null;
let trackedTabIds = new Set();
let activeTabListener = null;
let updatedTabListener = null;
let sessionMetaEvents = [];
let sessionMetaEventSeq = 0;
let sessionStartedAtMs = 0;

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

async function resolveAppOrigin() {
  const fromParam = params.get("appOrigin");
  if (fromParam && isLocalhostOrigin(fromParam) && (await canReachAppOrigin(fromParam))) {
    localStorage.setItem(APP_ORIGIN_STORAGE_KEY, fromParam);
    return fromParam;
  }

  const cached = localStorage.getItem(APP_ORIGIN_STORAGE_KEY);
  if (cached && isLocalhostOrigin(cached) && (await canReachAppOrigin(cached))) {
    return cached;
  }

  for (const origin of APP_ORIGIN_CANDIDATES) {
    if (await canReachAppOrigin(origin)) {
      localStorage.setItem(APP_ORIGIN_STORAGE_KEY, origin);
      return origin;
    }
  }

  return APP_ORIGIN_CANDIDATES[0];
}

async function prepareSignedUpload(appOrigin, videoBlob, fileName) {
  const mimeType = (videoBlob && videoBlob.type) || "video/webm";
  const response = await fetch(`${appOrigin}/api/process/upload-url`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      fileName,
      mimeType,
      sizeBytes: videoBlob.size,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to prepare upload (${response.status})`);
  }

  return response.json();
}

async function uploadToSignedUrl(target, videoBlob) {
  const response = await fetch(target.uploadUrl, {
    method: target.method || "PUT",
    headers: target.headers,
    body: videoBlob,
  });

  if (!response.ok) {
    throw new Error(`Storage upload failed with status ${response.status}`);
  }
}

function setStatus(text) {
  statusEl.textContent = text;
}

function setRecordingUI(isRecording) {
  startBtn.disabled = isRecording;
  stopBtn.disabled = !isRecording;
  indicatorEl.classList.toggle("is-visible", isRecording);
}

function getBestMimeType() {
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];

  for (const mimeType of candidates) {
    if (MediaRecorder.isTypeSupported(mimeType)) return mimeType;
  }

  return "video/webm";
}

function streamHasStopped() {
  if (!activeStream) return true;
  return activeStream.getTracks().every((track) => track.readyState === "ended");
}

function stopStreamTracks() {
  if (!activeStream) return;
  for (const track of activeStream.getTracks()) {
    track.stop();
  }
  activeStream = null;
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

async function startWindowEventCapture(sessionStartedAt) {
  currentCaptureSessionId = createSessionId();
  trackedTabIds = new Set();
  sessionMetaEvents = [];
  sessionMetaEventSeq = 0;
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

  const rawEvents = [...sessionMetaEvents, ...responseList.flat()].sort((a, b) => {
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

  return { sessionId, rawEvents };
}

function buildTraceStats(rawEvents) {
  const uniqueTabs = new Set();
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

function mapRawToLegacyAction(event) {
  if (!event || typeof event !== "object") return "activity";

  if (event.type === "ui.click") {
    if (event.details?.isButton) return "click button";
    if (event.details?.isLink) return "click link";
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

function toLegacyActivities(rawEvents) {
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

function buildTrace(rawEvents, sessionId, traceStartedAt, traceCompletedAt, videoOffsetMs) {
  return {
    version: "2.0",
    sessionId,
    startedAt: traceStartedAt,
    completedAt: traceCompletedAt,
    rawEvents,
    semanticActions: [],
    stats: buildTraceStats(rawEvents),
    videoOffsetMs: typeof videoOffsetMs === "number" && Number.isFinite(videoOffsetMs) ? videoOffsetMs : 0,
  };
}

async function startRecording() {
  if (mediaRecorder && mediaRecorder.state === "recording") return;

  setStatus("Choose what to record (tab/window/screen) in the picker...");

  try {
    activeStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 30, max: 30 },
        resizeMode: "none",
      },
      audio: true,
    });
  } catch {
    setStatus("Recording was cancelled or permission was denied.");
    setRecordingUI(false);
    return;
  }

  recordedChunks = [];
  startedAt = new Date().toISOString();
  const eventCaptureState = await startWindowEventCapture(startedAt);

  const [videoTrack] = activeStream.getVideoTracks();
  const { width, height } = videoTrack?.getSettings() ?? {};

  const mimeType = getBestMimeType();
  mediaRecorder = new MediaRecorder(activeStream, { mimeType });

  mediaRecorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      recordedChunks.push(event.data);
    }
  };

  mediaRecorder.onerror = () => {
    setStatus("Recording failed. Try again.");
    setRecordingUI(false);
    stopStreamTracks();
    void stopWindowEventCapture();
    mediaRecorder = null;
    recordedChunks = [];
  };

  for (const track of activeStream.getTracks()) {
    track.onended = () => {
      if (mediaRecorder && mediaRecorder.state === "recording") {
        stopRecording();
      }
    };
  }

  videoOffsetMs = Date.now() - Date.parse(startedAt);
  mediaRecorder.start(1000);
  setRecordingUI(true);
  const captureStatus = eventCaptureState.ok
    ? ` Activity tracking is on across ${eventCaptureState.tabsTracked} tab(s).`
    : ` Activity tracking is off. ${eventCaptureState.warning}`;

  if (typeof width === "number" && typeof height === "number") {
    setStatus(
      `Recording at ${width}x${height}. You can switch tabs and come back here to stop.${captureStatus}`
    );
  } else {
    setStatus(`Recording... You can switch tabs and come back here to stop.${captureStatus}`);
  }
}

async function stopRecording() {
  if (!mediaRecorder || mediaRecorder.state !== "recording") {
    if (streamHasStopped()) {
      setRecordingUI(false);
    }
    return;
  }

  stopBtn.disabled = true;
  setStatus("Stopping recording...");

  const recorder = mediaRecorder;
  const mimeType = recorder.mimeType || "video/webm";

  const videoBlobPromise = new Promise((resolve, reject) => {
    recorder.addEventListener(
      "stop",
      () => {
        resolve(new Blob(recordedChunks, { type: mimeType }));
      },
      { once: true }
    );
    recorder.addEventListener(
      "error",
      () => {
        reject(new Error("Recording encountered an error while stopping."));
      },
      { once: true }
    );
  });

  recorder.stop();
  stopStreamTracks();

  let videoBlob;
  try {
    videoBlob = await videoBlobPromise;
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Failed to finalize recording.");
    setRecordingUI(false);
    mediaRecorder = null;
    recordedChunks = [];
    return;
  }

  const completedAt = new Date().toISOString();
  const captureResult = await stopWindowEventCapture();
  const sessionId = captureResult.sessionId || createSessionId();
  const rawEvents = Array.isArray(captureResult.rawEvents) ? captureResult.rawEvents : [];

  const trace = buildTrace(rawEvents, sessionId, startedAt || completedAt, completedAt, videoOffsetMs);
  const legacyActivities = toLegacyActivities(rawEvents);

  if (rawEvents.length > 0) {
    setStatus(`Uploading recording and ${rawEvents.length} trace events to storage...`);
  } else {
    setStatus("Uploading recording to storage...");
  }

  try {
    const appOrigin = await resolveAppOrigin();
    const uploadTarget = await prepareSignedUpload(appOrigin, videoBlob, "browser-recording.webm");
    await uploadToSignedUrl(uploadTarget, videoBlob);

    setStatus("Finalizing process...");
    const response = await fetch(`${appOrigin}/api/process/complete`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sourceTabId: Number.isFinite(sourceTabId) ? sourceTabId : null,
        startedAt: startedAt || completedAt,
        completedAt,
        note: "Browser recording completed from extension",
        trace,
        activities: legacyActivities,
        uploadedVideo: uploadTarget.uploadedVideo,
      }),
    });

    if (!response.ok) {
      throw new Error(`Upload failed with status ${response.status}`);
    }

    const { processId } = await response.json();

    setStatus("Done. Opening completion page...");
    chrome.tabs.create({
      url: `${appOrigin}/process-completed?processId=${encodeURIComponent(processId)}`,
    });
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Failed to upload recording.");
    startBtn.disabled = false;
    stopBtn.disabled = true;
    indicatorEl.classList.remove("is-visible");
    return;
  }

  mediaRecorder = null;
  recordedChunks = [];
  startedAt = null;
  videoOffsetMs = 0;
  detachActivityListeners();
  isEventCaptureRunning = false;
  setRecordingUI(false);
}

startBtn.addEventListener("click", startRecording);
stopBtn.addEventListener("click", stopRecording);

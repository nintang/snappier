const params = new URLSearchParams(window.location.search);
const sourceTabId = Number(params.get("tabId"));
const EVENT_RECORDER_START = "TREEHACKS_EVENT_RECORDER_START";
const EVENT_RECORDER_STOP = "TREEHACKS_EVENT_RECORDER_STOP";
const SUPPORTED_PROTOCOLS = new Set(["http:", "https:"]);

const statusEl = document.getElementById("status");
const indicatorEl = document.getElementById("indicator");
const startBtn = document.getElementById("start");
const stopBtn = document.getElementById("stop");

document.title = "\u200B";

let activeStream = null;
let mediaRecorder = null;
let recordedChunks = [];
let startedAt = null;
let isEventCaptureRunning = false;
let currentCaptureSessionId = null;
let trackedTabIds = new Set();
let activeTabListener = null;
let updatedTabListener = null;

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

async function ensureTabCaptureStarted(tabId, sessionStartedAt, sessionId) {
  if (!Number.isFinite(tabId) || tabId <= 0) return false;

  try {
    const tab = await chrome.tabs.get(tabId);
    if (!isCapturableTab(tab)) return false;

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content-recorder.js"],
    });

    const response = await chrome.tabs.sendMessage(tabId, {
      type: EVENT_RECORDER_START,
      startedAt: sessionStartedAt,
      sessionId,
    });

    if (response && response.ok) {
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
  currentCaptureSessionId = self.crypto?.randomUUID
    ? self.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  trackedTabIds = new Set();

  const tabs = await chrome.tabs.query({ currentWindow: true });
  const startTasks = tabs
    .filter(isCapturableTab)
    .map((tab) => ensureTabCaptureStarted(tab.id, sessionStartedAt, currentCaptureSessionId));

  const startedFlags = await Promise.all(startTasks);
  const startedCount = startedFlags.filter(Boolean).length;

  activeTabListener = (activeInfo) => {
    if (!isEventCaptureRunning || !currentCaptureSessionId) return;
    void ensureTabCaptureStarted(activeInfo.tabId, sessionStartedAt, currentCaptureSessionId);
  };
  updatedTabListener = (tabId, changeInfo, tab) => {
    if (!isEventCaptureRunning || !currentCaptureSessionId) return;
    if (changeInfo.status !== "complete") return;
    if (!isCapturableTab(tab)) return;
    void ensureTabCaptureStarted(tabId, sessionStartedAt, currentCaptureSessionId);
  };

  chrome.tabs.onActivated.addListener(activeTabListener);
  chrome.tabs.onUpdated.addListener(updatedTabListener);

  isEventCaptureRunning = startedCount > 0;
  if (!isEventCaptureRunning) {
    return {
      ok: false,
      warning: "No capturable browser tabs were available for activity tracking.",
    };
  }

  return {
    ok: true,
    warning: null,
    tabsTracked: startedCount,
  };
}

async function stopWindowEventCapture() {
  if (!isEventCaptureRunning || !currentCaptureSessionId) {
    detachActivityListeners();
    currentCaptureSessionId = null;
    trackedTabIds = new Set();
    return [];
  }

  const tabIds = Array.from(trackedTabIds);
  const responseList = await Promise.all(
    tabIds.map(async (tabId) => {
      try {
        const response = await chrome.tabs.sendMessage(tabId, {
          type: EVENT_RECORDER_STOP,
          sessionId: currentCaptureSessionId,
        });
        return response && Array.isArray(response.events) ? response.events : [];
      } catch {
        return [];
      }
    })
  );

  const activities = responseList.flat().sort((a, b) => {
    const aTime = typeof a?.timestamp === "string" ? Date.parse(a.timestamp) : 0;
    const bTime = typeof b?.timestamp === "string" ? Date.parse(b.timestamp) : 0;
    return aTime - bTime;
  });

  detachActivityListeners();
  isEventCaptureRunning = false;
  currentCaptureSessionId = null;
  trackedTabIds = new Set();
  return activities;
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
  } catch (error) {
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
  const activities = await stopWindowEventCapture();

  const formData = new FormData();
  formData.append("sourceTabId", Number.isFinite(sourceTabId) ? String(sourceTabId) : "");
  formData.append("startedAt", startedAt || completedAt);
  formData.append("completedAt", completedAt);
  formData.append("note", "Browser recording completed from extension");
  formData.append("video", videoBlob, "browser-recording.webm");
  formData.append("activities", JSON.stringify(activities));

  if (activities.length > 0) {
    setStatus(`Uploading recording and ${activities.length} captured activity events...`);
  } else {
    setStatus("Uploading recording...");
  }

  try {
    const response = await fetch("http://localhost:3000/api/process/complete", {
      method: "POST",
      body: formData,
    });

    if (!response.ok) {
      throw new Error(`Upload failed with status ${response.status}`);
    }

    const { processId } = await response.json();

    setStatus("Done. Opening completion page...");
    chrome.tabs.create({
      url: `http://localhost:3000/process-completed?processId=${encodeURIComponent(processId)}`,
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
  detachActivityListeners();
  isEventCaptureRunning = false;
  setRecordingUI(false);
}

startBtn.addEventListener("click", startRecording);
stopBtn.addEventListener("click", stopRecording);

const params = new URLSearchParams(window.location.search);
const sourceTabId = Number(params.get("tabId"));

const statusEl = document.getElementById("status");
const indicatorEl = document.getElementById("indicator");
const startBtn = document.getElementById("start");
const stopBtn = document.getElementById("stop");

document.title = "\u200B";

let activeStream = null;
let mediaRecorder = null;
let recordedChunks = [];
let startedAt = null;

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
  if (typeof width === "number" && typeof height === "number") {
    setStatus(`Recording at ${width}x${height}. You can switch tabs and come back here to stop.`);
  } else {
    setStatus("Recording... You can switch tabs and come back here to stop.");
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

  const formData = new FormData();
  formData.append("sourceTabId", Number.isFinite(sourceTabId) ? String(sourceTabId) : "");
  formData.append("startedAt", startedAt || completedAt);
  formData.append("completedAt", completedAt);
  formData.append("note", "Browser recording completed from extension");
  formData.append("video", videoBlob, "browser-recording.webm");

  setStatus("Uploading recording...");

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
  setRecordingUI(false);
}

startBtn.addEventListener("click", startRecording);
stopBtn.addEventListener("click", stopRecording);

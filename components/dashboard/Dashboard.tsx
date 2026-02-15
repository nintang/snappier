"use client";

import { useState, useEffect, useRef, useCallback, type ChangeEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Sparkles, Video, Upload, Square, Mic } from "lucide-react";
import { AppHeader } from "../ui/AppHeader";
import { WorkflowCard } from "./WorkflowCard";
import { RecordingItem } from "./RecordingItem";
import {
  getBestMimeType,
  buildTrace,
  toLegacyActivities,
  createSessionId,
  type RawEvent,
} from "@/lib/recording";
import { formatDuration, formatRelativeTime } from "@/lib/process-presenter";
import styles from "./Dashboard.module.css";

const WORKFLOW_CARD_PRESETS = [
  {
    icon: "file-text" as const,
    iconColor: "#E86A33",
    iconBg: "#FFF3EC",
  },
  {
    icon: "users" as const,
    iconColor: "#3B82F6",
    iconBg: "#EFF6FF",
  },
  {
    icon: "message-square" as const,
    iconColor: "#8B5CF6",
    iconBg: "#F5F3FF",
  },
];

type RecordingState = "idle" | "starting" | "recording" | "stopping" | "uploading";
type RecordingMode = "video" | "audio";

type ProcessSummary = {
  id: string;
  startedAt: string;
  completedAt: string;
  workflow: string;
  source: string;
  status: "succeeded" | "failed" | "cancelled";
};

type ProcessListResponse = {
  processes?: ProcessSummary[];
};

function getRecordingStatusUI(status: ProcessSummary["status"]) {
  if (status === "failed") {
    return { metaLabel: "Upload failed", metaColor: "#DC2626", statusColor: "#DC2626" };
  }
  if (status === "cancelled") {
    return { metaLabel: "Incomplete", metaColor: "#78716C", statusColor: "#D6D3D1" };
  }
  return { metaLabel: "Ready", metaColor: undefined, statusColor: "#10B981" };
}

function getWorkflowCardPreset(index: number) {
  return WORKFLOW_CARD_PRESETS[index % WORKFLOW_CARD_PRESETS.length];
}

function sendExtensionMessage(
  extId: string,
  message: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chromeRuntime = (globalThis as any).chrome?.runtime;
      if (!chromeRuntime?.sendMessage) {
        reject(new Error("Chrome extension API not available"));
        return;
      }
      chromeRuntime.sendMessage(extId, message, (response: Record<string, unknown>) => {
        if (chromeRuntime.lastError) {
          reject(new Error(chromeRuntime.lastError.message));
          return;
        }
        resolve(response || {});
      });
    } catch (err) {
      reject(err);
    }
  });
}

const EXT_ID_STORAGE_KEY = "snappier.extId";

export function Dashboard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sourceTabId = searchParams.get("tabId");

  // Resolve extId: prefer URL param, fall back to sessionStorage from a previous visit
  const resolvedExtId = (() => {
    const fromUrl = searchParams.get("extId");
    if (fromUrl) {
      try { sessionStorage.setItem(EXT_ID_STORAGE_KEY, fromUrl); } catch { /* ignore */ }
      return fromUrl;
    }
    try { return sessionStorage.getItem(EXT_ID_STORAGE_KEY); } catch { return null; }
  })();
  const extId = resolvedExtId;

  const [recordingState, setRecordingState] = useState<RecordingState>("idle");
  const [recordingMode, setRecordingMode] = useState<RecordingMode>("video");
  const [extensionAvailable, setExtensionAvailable] = useState<boolean | null>(null);
  const [statusText, setStatusText] = useState("");
  const [resolution, setResolution] = useState<{ width: number; height: number } | null>(null);
  const [recentRecordings, setRecentRecordings] = useState<ProcessSummary[]>([]);
  const [recordingsError, setRecordingsError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<string | null>(null);
  const eventCaptureRef = useRef<{
    started: boolean;
    ok: boolean;
    tabsTracked: number;
    warning: string | null;
  } | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  // Check if extension is available on mount
  useEffect(() => {
    if (!extId) {
      setExtensionAvailable(false);
      return;
    }
    sendExtensionMessage(extId, { action: "ping" })
      .then((res) => setExtensionAvailable(Boolean(res?.ok)))
      .catch(() => setExtensionAvailable(false));
  }, [extId]);

  useEffect(() => {
    let canceled = false;

    const loadRecentRecordings = async () => {
      setRecordingsError(null);
      try {
        const response = await fetch("/api/process?limit=6", { cache: "no-store" });
        if (!response.ok) {
          throw new Error(`Failed to fetch recordings (${response.status})`);
        }
        const body = (await response.json()) as ProcessListResponse;
        if (canceled) return;
        setRecentRecordings(Array.isArray(body.processes) ? body.processes : []);
      } catch (error) {
        if (canceled) return;
        setRecordingsError(error instanceof Error ? error.message : "Unable to load recordings.");
      }
    };

    void loadRecentRecordings();

    return () => {
      canceled = true;
    };
  }, []);

  const stopStreamTracks = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  }, []);

  // stopRecording needs to be declared before startRecording references it
  const stopRecordingRef = useRef<(() => Promise<void>) | undefined>(undefined);

  const stopRecording = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") return;

    setRecordingState("stopping");
    setStatusText("Stopping recording...");

    const mimeType = recorder.mimeType || "video/webm";

    const videoBlobPromise = new Promise<Blob>((resolve, reject) => {
      recorder.addEventListener("stop", () => {
        resolve(new Blob(chunksRef.current, { type: mimeType }));
      }, { once: true });
      recorder.addEventListener("error", () => {
        reject(new Error("Recording encountered an error while stopping."));
      }, { once: true });
    });

    recorder.stop();
    stopStreamTracks();

    let videoBlob: Blob;
    try {
      videoBlob = await videoBlobPromise;
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : "Failed to finalize recording.");
      setRecordingState("idle");
      recorderRef.current = null;
      chunksRef.current = [];
      return;
    }

    const completedAt = new Date().toISOString();

    // Collect events from extension
    let rawEvents: RawEvent[] = [];
    let sessionId = createSessionId();
    if (extId) {
      try {
        const res = await sendExtensionMessage(extId, { action: "stopEventCapture" });
        if (Array.isArray(res.rawEvents)) rawEvents = res.rawEvents as RawEvent[];
        if (typeof res.sessionId === "string") sessionId = res.sessionId;
      } catch (err) {
        console.warn("[Dashboard] Failed to collect events from extension:", err);
      }
    }

    setRecordingState("uploading");
    if (rawEvents.length > 0) {
      setStatusText(`Uploading recording and ${rawEvents.length} trace events...`);
    } else {
      setStatusText("Uploading recording...");
    }

    const trace = buildTrace(rawEvents, sessionId, startedAtRef.current || completedAt, completedAt);
    const legacyActivities = toLegacyActivities(rawEvents);

    const formData = new FormData();
    formData.append("sourceTabId", sourceTabId || "");
    formData.append("startedAt", startedAtRef.current || completedAt);
    formData.append("completedAt", completedAt);
    formData.append("note", "Browser recording completed from extension");
    formData.append("video", videoBlob, "browser-recording.webm");
    formData.append("trace", JSON.stringify(trace));
    formData.append("activities", JSON.stringify(legacyActivities));

    try {
      const response = await fetch("/api/process/complete", {
        method: "POST",
        body: formData,
      });

      const body = (await response.json().catch(() => null)) as { processId?: string; error?: string } | null;

      if (!response.ok) {
        throw new Error(body?.error || `Upload failed with status ${response.status}`);
      }

      const processId = body?.processId;
      if (!processId) throw new Error("Server did not return a process ID.");
      setStatusText("Done. Opening results...");
      router.push(`/recording-complete?processId=${encodeURIComponent(processId)}`);
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : "Failed to upload recording.");
      setRecordingState("idle");
    }

    recorderRef.current = null;
    chunksRef.current = [];
    startedAtRef.current = null;
    eventCaptureRef.current = null;
    setResolution(null);
  }, [extId, sourceTabId, router, stopStreamTracks, recordingMode]);

  // Keep stopRecordingRef in sync
  stopRecordingRef.current = stopRecording;

  const uploadRecordingFile = useCallback(
    async (file: File) => {
      setRecordingState("uploading");
      setStatusText(`Uploading ${file.name}...`);

      const startedAt = new Date().toISOString();
      const completedAt = startedAt;
      const formData = new FormData();
      formData.append("sourceTabId", sourceTabId || "");
      formData.append("startedAt", startedAt);
      formData.append("completedAt", completedAt);
      formData.append("note", `Uploaded recording: ${file.name}`);
      formData.append("video", file, file.name);

      try {
        const response = await fetch("/api/process/complete", {
          method: "POST",
          body: formData,
        });

        if (!response.ok) {
          throw new Error(`Upload failed with status ${response.status}`);
        }

        const { processId } = (await response.json()) as { processId: string };
        setStatusText("Upload complete. Opening results...");
        router.push(`/recording-complete?processId=${encodeURIComponent(processId)}`);
      } catch (error) {
        setStatusText(error instanceof Error ? error.message : "Failed to upload recording.");
        setRecordingState("idle");
      }
    },
    [router, sourceTabId]
  );

  const handleUploadInputChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const [file] = Array.from(event.target.files || []);
      event.target.value = "";
      if (!file) return;
      await uploadRecordingFile(file);
    },
    [uploadRecordingFile]
  );

  const startRecording = useCallback(async () => {
    if (recordingState !== "idle") return;
    setRecordingState("starting");
    setStatusText("Choose what to record (tab/window/screen) in the picker...");

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 30 } },
        audio: true,
      });
    } catch {
      setStatusText("Recording was cancelled or permission was denied.");
      setRecordingState("idle");
      return;
    }

    streamRef.current = stream;
    chunksRef.current = [];
    startedAtRef.current = new Date().toISOString();

    // Start event capture via extension — attempt even if initial ping failed,
    // the extension may have become available after mount.
    let eventResult = {
      started: false,
      ok: false,
      tabsTracked: 0,
      warning: null as string | null,
    };
    if (extId) {
      try {
        const res = await sendExtensionMessage(extId, {
          action: "startEventCapture",
          startedAt: startedAtRef.current,
        });
        eventResult = {
          started: true,
          ok: Boolean(res.ok),
          tabsTracked: Number(res.tabsTracked) || 0,
          warning: typeof res.warning === "string" ? res.warning : null,
        };
        // Update availability state if extension responded
        if (!extensionAvailable) setExtensionAvailable(true);
      } catch (err) {
        console.warn("[Dashboard] Failed to start event capture via extension:", err);
      }
    }
    eventCaptureRef.current = eventResult;

    const [videoTrack] = stream.getVideoTracks();
    const settings = videoTrack?.getSettings();
    if (settings?.width && settings?.height) {
      setResolution({ width: settings.width, height: settings.height });
    }

    const mimeType = getBestMimeType();
    const recorder = new MediaRecorder(stream, { mimeType });
    recorderRef.current = recorder;

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.onerror = () => {
      setStatusText("Recording failed. Try again.");
      setRecordingState("idle");
      stopStreamTracks();
      recorderRef.current = null;
      chunksRef.current = [];
    };

    for (const track of stream.getTracks()) {
      track.onended = () => {
        if (recorderRef.current && recorderRef.current.state === "recording") {
          stopRecordingRef.current?.();
        }
      };
    }

    recorder.start(1000);
    setRecordingState("recording");
    setRecordingMode("video");

    const captureStatus = eventResult.started
      ? eventResult.tabsTracked > 0
        ? ` Activity tracking on across ${eventResult.tabsTracked} tab(s).`
        : " Activity tracking is waiting for a capturable tab."
      : " Activity tracking is off.";

    const warningSuffix = eventResult.warning ? ` ${eventResult.warning}` : "";
    if (settings?.width && settings?.height) {
      setStatusText(`Recording at ${settings.width}×${settings.height}.${captureStatus}${warningSuffix}`);
    } else {
      setStatusText(`Recording...${captureStatus}${warningSuffix}`);
    }
  }, [recordingState, extId, extensionAvailable, stopStreamTracks]);

  const startAudioRecording = useCallback(async () => {
    if (recordingState !== "idle") return;
    setRecordingState("starting");
    setStatusText("Choose what to record (tab/window/screen) in the picker...");

    let displayStream: MediaStream;
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 30 } },
        audio: true,
      });
    } catch {
      setStatusText("Recording was cancelled or permission was denied.");
      setRecordingState("idle");
      return;
    }

    // Also capture microphone audio for transcription
    let micStream: MediaStream | null = null;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      // Proceed without mic — tab/system audio may still be available
    }

    // Combine display + mic audio tracks into one stream
    const combinedTracks = [...displayStream.getVideoTracks()];
    const audioContext = new AudioContext();
    const destination = audioContext.createMediaStreamDestination();

    for (const track of displayStream.getAudioTracks()) {
      audioContext.createMediaStreamSource(new MediaStream([track])).connect(destination);
    }
    if (micStream) {
      for (const track of micStream.getAudioTracks()) {
        audioContext.createMediaStreamSource(new MediaStream([track])).connect(destination);
      }
    }
    for (const track of destination.stream.getAudioTracks()) {
      combinedTracks.push(track);
    }

    const stream = new MediaStream(combinedTracks);
    streamRef.current = stream;
    chunksRef.current = [];
    startedAtRef.current = new Date().toISOString();

    // Start event capture via extension
    let eventResult = {
      started: false,
      ok: false,
      tabsTracked: 0,
      warning: null as string | null,
    };
    if (extId) {
      try {
        const res = await sendExtensionMessage(extId, {
          action: "startEventCapture",
          startedAt: startedAtRef.current,
        });
        eventResult = {
          started: true,
          ok: Boolean(res.ok),
          tabsTracked: Number(res.tabsTracked) || 0,
          warning: typeof res.warning === "string" ? res.warning : null,
        };
        if (!extensionAvailable) setExtensionAvailable(true);
      } catch (err) {
        console.warn("[Dashboard] Failed to start event capture via extension:", err);
      }
    }
    eventCaptureRef.current = eventResult;

    const [videoTrack] = displayStream.getVideoTracks();
    const settings = videoTrack?.getSettings();
    if (settings?.width && settings?.height) {
      setResolution({ width: settings.width, height: settings.height });
    }

    const mimeType = getBestMimeType();
    const recorder = new MediaRecorder(stream, { mimeType });
    recorderRef.current = recorder;

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.onerror = () => {
      setStatusText("Recording failed. Try again.");
      setRecordingState("idle");
      stopStreamTracks();
      if (micStream) {
        for (const t of micStream.getTracks()) t.stop();
      }
      void audioContext.close();
      recorderRef.current = null;
      chunksRef.current = [];
    };

    // Stop recording if any track ends (e.g. user stops sharing)
    for (const track of displayStream.getTracks()) {
      track.onended = () => {
        if (recorderRef.current && recorderRef.current.state === "recording") {
          stopRecordingRef.current?.();
        }
        if (micStream) {
          for (const t of micStream.getTracks()) t.stop();
        }
        void audioContext.close();
      };
    }

    recorder.start(1000);
    setRecordingState("recording");
    setRecordingMode("audio");

    const micStatus = micStream ? " Mic on." : " Mic unavailable.";
    const captureStatus = eventResult.started
      ? eventResult.tabsTracked > 0
        ? ` Activity tracking on across ${eventResult.tabsTracked} tab(s).`
        : " Activity tracking is waiting for a capturable tab."
      : " Activity tracking is off (no extension).";
    const warningSuffix = eventResult.warning ? ` ${eventResult.warning}` : "";
    if (settings?.width && settings?.height) {
      setStatusText(`Recording at ${settings.width}×${settings.height}.${micStatus}${captureStatus}${warningSuffix}`);
    } else {
      setStatusText(`Recording...${micStatus}${captureStatus}${warningSuffix}`);
    }
  }, [recordingState, extId, extensionAvailable, stopStreamTracks]);

  const isRecording = recordingState === "recording";
  const isBusy = recordingState !== "idle";

  return (
    <div className={styles.page}>
      <AppHeader activeNav="start" />

      <div className={styles.main}>
        <section className={styles.hero}>
          {isRecording ? (
            <>
              <div className={styles.recordingIndicator}>
                <span className={styles.recordingDot} />
                <span>{recordingMode === "audio" ? "Recording with audio" : "Recording in progress"}</span>
              </div>
              <h1 className={styles.heroTitle}>
                {resolution
                  ? `Recording at ${resolution.width}×${resolution.height}`
                  : "Recording..."}
              </h1>
              <p className={styles.heroSub}>{statusText}</p>
              <div className={styles.ctaRow}>
                <button className={styles.ctaStop} onClick={stopRecording}>
                  <Square size={14} fill="white" />
                  <span>Stop Recording</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className={styles.heroLabel}>
                <Sparkles size={14} />
                <span>AI-Powered Capture</span>
              </div>
              <h1 className={styles.heroTitle}>What would you like to automate?</h1>
              <p className={styles.heroSub}>
                {recordingState === "uploading" || recordingState === "stopping"
                  ? statusText
                  : "Record a workflow in your browser or upload a recording to get started."}
              </p>
              <div className={styles.ctaRow}>
                <button
                  className={styles.ctaPrimary}
                  onClick={startRecording}
                  disabled={isBusy}
                >
                  <Video size={15} />
                  <span>Video</span>
                </button>
                <button
                  className={styles.ctaPrimary}
                  onClick={startAudioRecording}
                  disabled={isBusy}
                >
                  <Mic size={15} />
                  <span>Video & Audio</span>
                </button>
                <button
                  className={styles.ctaSecondary}
                  disabled={isBusy}
                  onClick={() => uploadInputRef.current?.click()}
                >
                  <Upload size={15} />
                  <span>Upload</span>
                </button>
              </div>
              <input
                ref={uploadInputRef}
                type="file"
                accept="video/*,audio/*"
                hidden
                onChange={handleUploadInputChange}
              />
              {statusText && (
                <p className={styles.statusText}>{statusText}</p>
              )}
            </>
          )}
        </section>

        <section className={styles.content}>
          <div className={styles.workflowsSection}>
            <div className={styles.sectionHeader}>
              <h2 className={styles.sectionTitle}>Recent Workflows</h2>
              <Link href="/runs" className={styles.viewAll}>
                View all
              </Link>
            </div>
            <div className={styles.workflowGrid}>
              {recentRecordings.slice(0, 3).map((recording, index) => {
                const preset = getWorkflowCardPreset(index);
                return (
                  <WorkflowCard
                    key={recording.id}
                    id={recording.id}
                    name={recording.workflow}
                    description={`Source: ${recording.source}`}
                    icon={preset.icon}
                    iconColor={preset.iconColor}
                    iconBg={preset.iconBg}
                    status={recording.status === "succeeded" ? "active" : "draft"}
                    time={formatRelativeTime(recording.completedAt)}
                  />
                );
              })}
              {recentRecordings.length === 0 && (
                <p className={styles.statusText}>
                  {recordingsError || "No workflows yet. Complete a recording to generate one."}
                </p>
              )}
            </div>
          </div>

          <div className={styles.recordingsSection}>
            <div className={styles.sectionHeader}>
              <h2 className={styles.sectionTitle}>Recent Recordings</h2>
              <Link href="/runs" className={styles.viewAll}>
                View all
              </Link>
            </div>
            <div className={styles.recordingsList}>
              {recentRecordings.map((recording) => {
                const statusUI = getRecordingStatusUI(recording.status);
                const duration = formatDuration(recording.startedAt, recording.completedAt);
                return (
                  <RecordingItem
                    key={recording.id}
                    id={recording.id}
                    name={`${recording.workflow}.webm`}
                    meta={`${duration} · ${statusUI.metaLabel}`}
                    metaColor={statusUI.metaColor}
                    statusColor={statusUI.statusColor}
                    href={`/recording-complete?processId=${encodeURIComponent(recording.id)}`}
                  />
                );
              })}
              {recentRecordings.length === 0 && (
                <p className={styles.statusText}>
                  {recordingsError || "No recordings yet. Record or upload one to get started."}
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

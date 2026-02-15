"use client";

import { useState, useEffect, useRef, useCallback, type ChangeEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  ChevronLeft,
  ChevronRight,
  Mic,
  Sparkles,
  Video,
  Square,
  ExternalLink,
  Upload,
} from "lucide-react";
import { AppHeader } from "../ui/AppHeader";
import { ConnectedApps } from "./ConnectedApps";
import {
  getBestMimeType,
} from "@/lib/recording";
import styles from "./Dashboard.module.css";

type RecordingState = "idle" | "starting" | "recording" | "stopping" | "uploading";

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

type UploadedVideoRef = {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

type SignedUploadResponse = {
  uploadUrl: string;
  method?: string;
  headers?: Record<string, string>;
  uploadedVideo: UploadedVideoRef;
};

export function Dashboard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sourceTabId = searchParams.get("tabId");
  const [recordingState, setRecordingState] = useState<RecordingState>("idle");
  const [statusText, setStatusText] = useState("");
  const [resolution, setResolution] = useState<{ width: number; height: number } | null>(null);
  const [recentRecordings, setRecentRecordings] = useState<ProcessSummary[]>([]);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const carouselTrackRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let canceled = false;

    const loadRecentRecordings = async () => {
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
        console.error("Failed to load recordings:", error);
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

  const uploadVideoDirect = useCallback(async (video: Blob, fileName: string) => {
    const mimeType = video.type || "video/webm";
    const targetResponse = await fetch("/api/process/upload-url", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fileName,
        mimeType,
        sizeBytes: video.size,
      }),
    });
    if (!targetResponse.ok) {
      let message = `Failed to prepare upload (${targetResponse.status})`;
      try {
        const payload = (await targetResponse.json()) as { error?: string };
        if (payload?.error) message = payload.error;
      } catch {
        // Best effort only.
      }
      throw new Error(message);
    }

    const target = (await targetResponse.json()) as SignedUploadResponse;
    const uploadResponse = await fetch(target.uploadUrl, {
      method: target.method || "PUT",
      headers: target.headers,
      body: video,
    });
    if (!uploadResponse.ok) {
      throw new Error(`Storage upload failed with status ${uploadResponse.status}`);
    }

    return target.uploadedVideo;
  }, []);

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

    setRecordingState("uploading");
    setStatusText("Uploading recording to storage...");

    try {
      const uploadedVideo = await uploadVideoDirect(videoBlob, "browser-recording.webm");
      setStatusText("Finalizing process for AI analysis...");

      const response = await fetch("/api/process/complete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sourceTabId: sourceTabId || null,
          startedAt: startedAtRef.current || completedAt,
          completedAt,
          note: "Browser recording captured from dashboard",
          uploadedVideo,
        }),
      });

      if (!response.ok) {
        throw new Error(`Upload failed with status ${response.status}`);
      }

      const { processId } = await response.json();
      setStatusText("Done. Opening results...");
      router.push(`/recording-complete?processId=${encodeURIComponent(processId)}`);
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : "Failed to upload recording.");
      setRecordingState("idle");
    }

    recorderRef.current = null;
    chunksRef.current = [];
    startedAtRef.current = null;
    setResolution(null);
  }, [sourceTabId, router, stopStreamTracks, uploadVideoDirect]);

  // Keep stopRecordingRef in sync
  stopRecordingRef.current = stopRecording;

  const uploadRecordingFile = useCallback(
    async (file: File) => {
      setRecordingState("uploading");
      setStatusText(`Uploading ${file.name} to storage...`);

      const startedAt = new Date().toISOString();
      const completedAt = startedAt;

      try {
        const uploadedVideo = await uploadVideoDirect(file, file.name);
        setStatusText("Finalizing uploaded recording...");

        const response = await fetch("/api/process/complete", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            sourceTabId: sourceTabId || null,
            startedAt,
            completedAt,
            note: `Uploaded recording: ${file.name}`,
            uploadedVideo,
          }),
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
    [router, sourceTabId, uploadVideoDirect]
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

  const startRecording = useCallback(async (requireAudio = false) => {
    if (recordingState !== "idle") return;
    setRecordingState("starting");
    setStatusText(
      requireAudio
        ? "Choose what to record and enable audio in the picker..."
        : "Choose what to record (tab/window/screen) in the picker..."
    );

    let displayStream: MediaStream;
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 30 } },
        audio: requireAudio,
      });
    } catch {
      setStatusText("Recording was cancelled or permission was denied.");
      setRecordingState("idle");
      return;
    }

    let stream = displayStream;
    let usingMicrophoneFallback = false;
    if (requireAudio && stream.getAudioTracks().length === 0) {
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const [micTrack] = micStream.getAudioTracks();
        if (micTrack) {
          stream = new MediaStream([...displayStream.getVideoTracks(), micTrack]);
          usingMicrophoneFallback = true;
        }
      } catch {
        // Keep going so we can show a specific "no audio captured" message below.
      }
    }

    if (requireAudio && stream.getAudioTracks().length === 0) {
      for (const track of displayStream.getTracks()) {
        track.stop();
      }
      setStatusText(
        "No audio source was captured. Enable tab audio or allow microphone access, then try again."
      );
      setRecordingState("idle");
      return;
    }

    streamRef.current = stream;
    chunksRef.current = [];
    startedAtRef.current = new Date().toISOString();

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

    if (settings?.width && settings?.height) {
      setStatusText(
        requireAudio
          ? `Recording at ${settings.width}×${settings.height} with audio${usingMicrophoneFallback ? " (microphone)" : ""}.`
          : `Recording at ${settings.width}×${settings.height}.`
      );
    } else {
      setStatusText(
        requireAudio
          ? `Recording with audio${usingMicrophoneFallback ? " (microphone)" : ""}...`
          : "Recording..."
      );
    }
  }, [recordingState, stopStreamTracks]);

  const isRecording = recordingState === "recording";
  const isBusy = recordingState !== "idle";

  const scrollCarousel = useCallback((direction: "prev" | "next") => {
    const track = carouselTrackRef.current;
    if (!track) return;
    const scrollAmount = Math.max(track.clientWidth / 3, 260);
    track.scrollBy({
      left: direction === "next" ? scrollAmount : -scrollAmount,
      behavior: "smooth",
    });
  }, []);

  return (
    <div className={styles.page}>
      <AppHeader activeNav="start" />

      <div className={styles.main}>
        <div className={styles.topContent}>
          <motion.section
            className={styles.hero}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          >
            {isRecording ? (
              <>
                <div className={styles.recordingIndicator}>
                  <span className={styles.recordingDot} />
                  <span>Recording in progress</span>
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
                <motion.div
                  className={styles.heroLabel}
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.1, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                >
                  <Sparkles size={14} />
                  <span>AI-Powered Capture</span>
                </motion.div>
                <motion.h1
                  className={styles.heroTitle}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.2, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                >
                  What would you like to automate?
                </motion.h1>
                <motion.p
                  className={styles.heroSub}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.3, duration: 0.5 }}
                >
                  Record a workflow in your browser or upload a recording to get started.
                </motion.p>
                <motion.div
                  className={styles.ctaRow}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.4, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                >
                  <button
                    className={styles.ctaPrimary}
                    onClick={() => {
                      void startRecording(false);
                    }}
                    disabled={isBusy}
                  >
                    <Video size={15} />
                    <span>Record Session</span>
                  </button>
                  <button
                    className={styles.ctaSecondary}
                    onClick={() => {
                      void startRecording(true);
                    }}
                    disabled={isBusy}
                  >
                    <Mic size={15} />
                    <span>Record with Audio</span>
                  </button>
                  <button
                    className={styles.ctaSecondary}
                    onClick={() => uploadInputRef.current?.click()}
                    disabled={isBusy}
                  >
                    <Upload size={15} />
                    <span>Upload Video</span>
                  </button>
                </motion.div>
                <input
                  ref={uploadInputRef}
                  type="file"
                  accept="video/*"
                  hidden
                  onChange={handleUploadInputChange}
                />
                {(recordingState === "uploading" || recordingState === "stopping") && statusText && (
                  <div className={styles.uploadBar}>
                    <div className={styles.uploadBarTrack}>
                      <div className={styles.uploadBarFill} />
                    </div>
                    <p className={styles.uploadBarText}>{statusText}</p>
                  </div>
                )}
              </>
            )}
          </motion.section>

          {recentRecordings.length > 0 && (
            <motion.section
              className={styles.content}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.5, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className={styles.carouselSection}>
                <div className={styles.sectionHeader}>
                  <h2 className={styles.sectionTitle}>Workflow Examples</h2>
                  <div className={styles.sectionActions}>
                    <Link href="/runs" className={styles.viewAll}>
                      View all
                    </Link>
                    <div className={styles.carouselControls}>
                      <button
                        type="button"
                        className={styles.carouselControl}
                        onClick={() => {
                          scrollCarousel("prev");
                        }}
                        aria-label="Scroll to previous workflow recording"
                      >
                        <ChevronLeft size={16} />
                      </button>
                      <button
                        type="button"
                        className={styles.carouselControl}
                        onClick={() => {
                          scrollCarousel("next");
                        }}
                        aria-label="Scroll to next workflow recording"
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  </div>
                </div>
                <div className={styles.carouselTrack} ref={carouselTrackRef}>
                  {recentRecordings.map((recording, index) => (
                    <motion.div
                      key={recording.id}
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      whileHover={{
                        y: -4,
                        transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] }
                      }}
                      transition={{
                        delay: 0.6 + index * 0.08,
                        duration: 0.5,
                        ease: [0.22, 1, 0.36, 1]
                      }}
                      style={{ display: 'contents' }}
                    >
                      <Link
                        href={`/studio/${encodeURIComponent(recording.id)}`}
                        className={styles.workflowRecordingCard}
                      >
                        <div className={styles.workflowRecordingVideoWrap}>
                          {recording.hasVideo ? (
                            <video
                              className={styles.workflowRecordingVideo}
                              src={`/api/process/${encodeURIComponent(recording.id)}/video`}
                              controls
                              preload="metadata"
                              playsInline
                              aria-label={`${recording.workflow} recording preview`}
                            />
                          ) : (
                            <div className={styles.workflowRecordingVideoFallback}>
                              <p className={styles.workflowRecordingVideoFallbackText}>No video available</p>
                            </div>
                          )}
                        </div>
                        <div className={styles.workflowRecordingBody}>
                          <h3 className={styles.workflowRecordingTitle}>{recording.workflow}</h3>
                          <p className={styles.workflowRecordingSubtitle}>Example recording</p>
                        </div>
                        <div className={styles.workflowRecordingIcon}>
                          <ExternalLink size={16} />
                        </div>
                      </Link>
                    </motion.div>
                  ))}
                </div>
              </div>
            </motion.section>
          )}
        </div>

        <ConnectedApps />
      </div>
    </div>
  );
}

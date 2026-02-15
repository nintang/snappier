"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Play, ChevronDown, ChevronRight } from "lucide-react";
import {
  findActiveTimestampId,
  type RecordingTimestamp,
} from "@/lib/process-presenter";
import type { Transcript } from "@/lib/process-store";
import { OverflowMarquee } from "@/components/ui/OverflowMarquee";
import styles from "./RecordingPanel.module.css";

type RecordingPanelProps = {
  processId: string;
  hasVideo: boolean;
  timestamps: RecordingTimestamp[];
  transcript: Transcript | null;
  transcriptLoading: boolean;
};

const AUTO_SCROLL_DEBOUNCE_MS = 250;

export function RecordingPanel({
  processId,
  hasVideo,
  timestamps,
  transcript,
  transcriptLoading,
}: RecordingPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const timestampRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const lastAutoScrollRef = useRef<{ id: string | null; at: number }>({
    id: null,
    at: 0,
  });
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSeconds, setCurrentSeconds] = useState(0);
  const [transcriptExpanded, setTranscriptExpanded] = useState(false);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentSeconds(0);
    timestampRefs.current.clear();
    lastAutoScrollRef.current = { id: null, at: 0 };
  }, [processId]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const syncFromVideo = () => {
      setCurrentSeconds(video.currentTime || 0);
    };

    const onPlay = () => {
      setIsPlaying(true);
      syncFromVideo();
    };
    const onPause = () => {
      setIsPlaying(false);
      syncFromVideo();
    };
    const onTimeUpdate = () => syncFromVideo();
    const onEnded = () => {
      setIsPlaying(false);
      syncFromVideo();
    };

    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("ended", onEnded);

    return () => {
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("ended", onEnded);
    };
  }, [processId]);

  const jumpTo = (seconds: number) => {
    const video = videoRef.current;
    if (!video || !hasVideo) return;

    video.currentTime = Math.max(0, Math.min(video.duration || seconds, seconds));
    setCurrentSeconds(video.currentTime);
  };

  const currentMs = Math.max(0, Math.trunc(currentSeconds * 1000));
  const activeTimestampId = useMemo(() => findActiveTimestampId(timestamps, currentMs), [timestamps, currentMs]);

  useEffect(() => {
    if (!isPlaying || !activeTimestampId) return;
    const row = timestampRefs.current.get(activeTimestampId);
    if (!row) return;

    const now = Date.now();
    const last = lastAutoScrollRef.current;
    if (last.id === activeTimestampId && now - last.at < AUTO_SCROLL_DEBOUNCE_MS) {
      return;
    }

    row.scrollIntoView({ block: "nearest", behavior: "smooth" });
    lastAutoScrollRef.current = { id: activeTimestampId, at: now };
  }, [activeTimestampId, isPlaying]);

  return (
    <div className={styles.panel}>
      <div className={styles.fixedTop}>
        <div className={styles.header}>
          <span className={styles.label}>Original Recording</span>
        </div>

        <div
          className={`${styles.videoPlayer} ${hasVideo ? styles.videoPlayerWithVideo : styles.videoPlayerPlaceholder}`}
        >
          {hasVideo ? (
            <video
              ref={videoRef}
              className={styles.videoNative}
              src={`/api/process/${encodeURIComponent(processId)}/video`}
              preload="metadata"
              playsInline
              controls
            />
          ) : (
            <div className={styles.playOverlay}>
              <div className={styles.playBtn}>
                <Play size={24} fill="white" color="white" />
              </div>
              <span className={styles.playText}>No video available</span>
            </div>
          )}
        </div>
      </div>

      {(transcript || transcriptLoading) && (
        <div className={styles.transcriptSection}>
          <button
            type="button"
            className={styles.transcriptHeader}
            onClick={() => setTranscriptExpanded((prev) => !prev)}
          >
            {transcriptExpanded ? (
              <ChevronDown size={14} />
            ) : (
              <ChevronRight size={14} />
            )}
            <span className={styles.transcriptLabel}>TRANSCRIPT</span>
          </button>
          {transcriptExpanded && (
            <div className={styles.transcriptBody}>
              {transcriptLoading && !transcript ? (
                <span className={styles.transcriptLoadingText}>
                  Transcribing audio...
                </span>
              ) : transcript ? (
                <p className={styles.transcriptText}>{transcript.fullText}</p>
              ) : null}
            </div>
          )}
        </div>
      )}

      <div className={styles.timestamps}>
        <span className={styles.timestampsLabel}>TIMESTAMPS</span>
        {timestamps.length > 0 ? (
          timestamps.map((ts) => (
            <button
              key={ts.id}
              type="button"
              className={`${styles.tsItem} ${activeTimestampId === ts.id ? styles.tsItemActive : ""}`}
              onClick={() => jumpTo(ts.startMs / 1000)}
              ref={(node) => {
                if (node) {
                  timestampRefs.current.set(ts.id, node);
                } else {
                  timestampRefs.current.delete(ts.id);
                }
              }}
            >
              <span className={styles.tsTime}>{ts.timeLabel}</span>
              <OverflowMarquee className={styles.tsLabel}>{ts.label}</OverflowMarquee>
            </button>
          ))
        ) : (
          <span className={styles.emptyTimestamps}>No captured actions</span>
        )}
      </div>
    </div>
  );
}

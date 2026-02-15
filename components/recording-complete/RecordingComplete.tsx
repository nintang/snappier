"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Play, RotateCcw, Trash2 } from "lucide-react";
import { AppHeader } from "../ui/AppHeader";
import styles from "./RecordingComplete.module.css";

type RecordingCompleteProps = {
  processId: string;
  hasVideo: boolean;
};

export function RecordingComplete({
  processId,
  hasVideo,
}: RecordingCompleteProps) {
  const router = useRouter();
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);

  const handleProcessRecording = () => {
    router.push(`/studio/${encodeURIComponent(processId)}`);
  };

  const handleRerecord = () => {
    router.push("/start");
  };

  const handleDiscard = async () => {
    if (isDiscarding) return;

    const confirmed = window.confirm("Discard this recording? This cannot be undone.");
    if (!confirmed) return;

    setIsDiscarding(true);
    setDiscardError(null);

    try {
      const response = await fetch(`/api/process/${encodeURIComponent(processId)}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        throw new Error(`Discard failed (${response.status})`);
      }
      router.push("/start");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to discard recording.";
      setDiscardError(message);
      setIsDiscarding(false);
    }
  };

  return (
    <div className={styles.page}>
      <AppHeader activeNav="start" />

      <section className={styles.body}>
        <h1 className={styles.title}>Review your recording</h1>
        <p className={styles.subtitle}>
          Preview your captured workflow before processing it into automated steps.
        </p>

        {hasVideo ? (
          <video
            className={styles.videoNative}
            src={`/api/process/${encodeURIComponent(processId)}/video`}
            controls
            preload="metadata"
          />
        ) : (
          <div className={`${styles.videoContainer} ${styles.videoContainerPlaceholder}`}>
            <div className={styles.videoPlaceholder}>
              <div className={styles.playOverlay}>
                <div className={styles.playBtn}>
                  <Play size={28} fill="white" color="white" />
                </div>
              </div>
              <span className={styles.videoPlaceholderText}>No video available</span>
            </div>
          </div>
        )}

        <div className={styles.ctaRow}>
          <button
            className={styles.ctaPrimary}
            onClick={handleProcessRecording}
            disabled={isDiscarding}
          >
            Process Recording
          </button>
          <button className={styles.ctaSecondary} onClick={handleRerecord} disabled={isDiscarding}>
            <RotateCcw size={14} />
            <span>Re-record</span>
          </button>
          <button
            className={styles.ctaGhost}
            onClick={handleDiscard}
            disabled={isDiscarding}
            aria-label={isDiscarding ? "Discarding recording" : "Discard recording"}
            title={isDiscarding ? "Discarding..." : "Discard recording"}
          >
            <Trash2 size={18} />
          </button>
        </div>
        {discardError && <p className={styles.errorText}>{discardError}</p>}
      </section>
    </div>
  );
}

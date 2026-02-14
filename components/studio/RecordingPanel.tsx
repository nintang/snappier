"use client";

import { Play, SkipBack, SkipForward, Volume2, Maximize2 } from "lucide-react";
import styles from "./RecordingPanel.module.css";

const TIMESTAMPS = [
  { time: "0:15", label: "Navigate to Gmail.com" },
  { time: "0:24", label: "Click Compose button" },
  { time: "0:38", label: "Type in subject field" },
  { time: "1:12", label: "Attach PDF invoice" },
  { time: "2:05", label: "Extract PDF data fields" },
  { time: "2:48", label: "Add row to Google Sheets" },
];

export function RecordingPanel() {
  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <span className={styles.label}>Original Recording</span>
      </div>

      <div className={styles.videoPlayer}>
        <div className={styles.playOverlay}>
          <div className={styles.playBtn}>
            <Play size={24} fill="white" color="white" />
          </div>
          <span className={styles.playText}>Click to play recording</span>
        </div>
      </div>

      <div className={styles.progressBarBg}>
        <div className={styles.progressBarFill} style={{ width: "35%" }} />
      </div>

      <div className={styles.controls}>
        <div className={styles.controlsLeft}>
          <button className={styles.controlBtn}>
            <SkipBack size={14} />
          </button>
          <button className={styles.controlBtnPlay}>
            <Play size={16} fill="currentColor" />
          </button>
          <button className={styles.controlBtn}>
            <SkipForward size={14} />
          </button>
          <span className={styles.timeDisplay}>1:24 / 3:42</span>
        </div>
        <div className={styles.controlsRight}>
          <button className={styles.controlBtn}>
            <Volume2 size={14} />
          </button>
          <button className={styles.controlBtn}>
            <Maximize2 size={14} />
          </button>
        </div>
      </div>

      <div className={styles.timestamps}>
        <span className={styles.timestampsLabel}>TIMESTAMPS</span>
        {TIMESTAMPS.map((ts) => (
          <div key={ts.time} className={styles.tsItem}>
            <span className={styles.tsTime}>{ts.time}</span>
            <span className={styles.tsLabel}>{ts.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

"use client";

import { Play } from "lucide-react";
import styles from "./Dashboard.module.css";

type RecordingItemProps = {
  id: string;
  name: string;
  meta: string;
  metaColor?: string;
  statusColor: string;
};

export function RecordingItem({
  name,
  meta,
  metaColor,
  statusColor,
}: RecordingItemProps) {
  return (
    <div className={styles.recordingCard}>
      <div className={styles.recThumb}>
        <Play size={14} fill="white" color="white" />
      </div>
      <div className={styles.recInfo}>
        <span className={styles.recName}>{name}</span>
        <span className={styles.recMeta} style={metaColor ? { color: metaColor } : undefined}>
          {meta}
        </span>
      </div>
      <div className={styles.recStatus} style={{ background: statusColor }} />
    </div>
  );
}

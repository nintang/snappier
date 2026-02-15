"use client";

import Link from "next/link";
import { Play } from "lucide-react";
import styles from "./Dashboard.module.css";

type RecordingItemProps = {
  id: string;
  name: string;
  meta: string;
  metaColor?: string;
  statusColor: string;
  href?: string;
};

export function RecordingItem({
  id,
  name,
  meta,
  metaColor,
  statusColor,
  href,
}: RecordingItemProps) {
  const content = (
    <>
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
    </>
  );

  if (href) {
    return (
      <Link href={href} className={styles.recordingCardLink} aria-label={`Open recording ${id}`}>
        {content}
      </Link>
    );
  }

  return (
    <div className={styles.recordingCard}>
      {content}
    </div>
  );
}

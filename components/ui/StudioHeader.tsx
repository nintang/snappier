"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft, Download, Save, Play, Plug } from "lucide-react";
import styles from "./StudioHeader.module.css";

type StudioHeaderProps = {
  title: string;
  onTitleChange?: (title: string) => void;
  connectionStatus?: "connected" | "partial" | "disconnected";
  connectionCount?: { connected: number; total: number };
};

export function StudioHeader({
  title,
  onTitleChange,
  connectionStatus = "partial",
  connectionCount = { connected: 2, total: 3 },
}: StudioHeaderProps) {
  const router = useRouter();

  return (
    <header className={styles.header}>
      <div className={styles.left}>
        <button
          className={styles.backBtn}
          onClick={() => router.push("/dashboard")}
          aria-label="Go back"
        >
          <ArrowLeft size={18} />
        </button>
        <input
          className={styles.titleInput}
          value={title}
          onChange={(e) => onTitleChange?.(e.target.value)}
          readOnly={!onTitleChange}
        />
        {connectionStatus !== "connected" && (
          <div className={styles.connectionIndicator}>
            <Plug size={12} className={styles.connectionIcon} />
            <span>
              {connectionCount.connected}/{connectionCount.total} connected
            </span>
          </div>
        )}
      </div>
      <div className={styles.right}>
        <button className={styles.secondaryBtn}>
          <Download size={14} />
          <span>Export</span>
        </button>
        <button className={styles.secondaryBtn}>
          <Save size={14} />
          <span>Save draft</span>
        </button>
        <button className={styles.primaryBtn}>
          <Play size={14} fill="white" />
          <span>Run Workflow</span>
        </button>
      </div>
    </header>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft, Download, Save, Play, Plug, RotateCcw, Check } from "lucide-react";
import styles from "./StudioHeader.module.css";

type StudioHeaderProps = {
  title: string;
  onTitleChange?: (title: string) => void;
  connectionStatus?: "connected" | "partial" | "disconnected";
  connectionCount?: { connected: number; total: number };
  onBack?: () => void;
  onExport?: () => void;
  hasDraft?: boolean;
  onResetDraft?: () => void;
  onRunWorkflow?: () => void;
  runDisabled?: boolean;
  runLabel?: string;
};

export function StudioHeader({
  title,
  onTitleChange,
  connectionStatus = "partial",
  connectionCount = { connected: 2, total: 3 },
  onBack,
  onExport,
  hasDraft = false,
  onResetDraft,
  onRunWorkflow,
  runDisabled = false,
  runLabel = "Run Workflow",
}: StudioHeaderProps) {
  const router = useRouter();

  return (
    <header className={styles.header}>
      <div className={styles.left}>
        <button
          className={styles.backBtn}
          onClick={() => {
            if (onBack) {
              onBack();
              return;
            }
            router.push("/start");
          }}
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
        <button className={styles.secondaryBtn} onClick={onExport} type="button">
          <Download size={14} />
          <span>Export</span>
        </button>
        {hasDraft ? (
          <button className={styles.secondaryBtn} onClick={onResetDraft} type="button" title="Discard local edits and reset to server version">
            <RotateCcw size={14} />
            <span>Reset</span>
          </button>
        ) : (
          <span className={styles.savedIndicator}>
            <Check size={14} />
            <span>Saved</span>
          </span>
        )}
        <button className={styles.primaryBtn} onClick={onRunWorkflow} disabled={runDisabled} type="button">
          <Play size={14} fill="white" />
          <span>{runLabel}</span>
        </button>
      </div>
    </header>
  );
}

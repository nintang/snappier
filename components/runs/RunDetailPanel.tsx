"use client";

import Link from "next/link";
import { X, Circle, CheckCircle, XCircle, ExternalLink } from "lucide-react";
import type { RunData } from "./RunsPage";
import styles from "./RunDetailPanel.module.css";

type RunDetailPanelProps = {
  run?: RunData;
};

const MOCK_STEPS = [
  { label: "Navigate to gmail.com", status: "success" },
  { label: "Click 'Compose' button", status: "success" },
  { label: "Type in subject field", status: "success" },
  { label: "Attach PDF invoice", status: "success" },
  { label: "Extract PDF data fields", status: "success" },
  { label: "Push to Google Sheets", status: "success" },
];

const STATUS_LABELS: Record<string, { color: string; bg: string; label: string }> = {
  succeeded: { color: "#059669", bg: "#ECFDF5", label: "Succeeded" },
  failed: { color: "#DC2626", bg: "#FEF2F2", label: "Failed" },
  cancelled: { color: "#78716C", bg: "#F5F5F4", label: "Cancelled" },
};

export function RunDetailPanel({ run }: RunDetailPanelProps) {
  if (!run) return null;

  const status = STATUS_LABELS[run.status];

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <span className={styles.title}>Run Details</span>
        <button className={styles.closeBtn}>
          <X size={16} />
        </button>
      </div>

      <div className={styles.divider} />

      <div className={styles.meta}>
        <div className={styles.metaRow}>
          <span className={styles.metaLabel}>Workflow</span>
          <span className={styles.metaValue}>{run.workflow}</span>
        </div>
        <div className={styles.metaRow}>
          <span className={styles.metaLabel}>Session ID</span>
          <span className={styles.metaValueMono}>sess_x7k9d</span>
        </div>
        <div className={styles.metaRow}>
          <span className={styles.metaLabel}>Duration</span>
          <span className={styles.metaValue}>{run.duration}</span>
        </div>
        <div className={styles.metaRow}>
          <span className={styles.metaLabel}>Status</span>
          <span
            className={styles.statusBadge}
            style={{ color: status.color, background: status.bg }}
          >
            <Circle size={6} fill={status.color} color={status.color} />
            {status.label}
          </span>
        </div>
      </div>

      <div className={styles.divider} />

      <span className={styles.sectionLabel}>EXECUTION STEPS</span>

      <div className={styles.steps}>
        {MOCK_STEPS.map((step, i) => (
          <div key={i} className={styles.stepRow}>
            {step.status === "success" ? (
              <CheckCircle size={16} color="#059669" />
            ) : (
              <XCircle size={16} color="#DC2626" />
            )}
            <span className={styles.stepLabel}>{step.label}</span>
          </div>
        ))}
      </div>

      <div className={styles.divider} />

      <Link href={`/studio/${run.id}`} className={styles.openStudio}>
        <ExternalLink size={14} />
        <span>Open in Studio</span>
      </Link>
    </div>
  );
}

"use client";

import { Circle } from "lucide-react";
import type { RunData } from "./RunsPage";
import styles from "./RunsTable.module.css";

type RunsTableProps = {
  runs: RunData[];
  selectedRun: string;
  onSelectRun: (id: string) => void;
  filter: "all" | "succeeded" | "failed";
  onFilterChange: (filter: "all" | "succeeded" | "failed") => void;
  emptyStateText?: string;
};

const STATUS_COLORS: Record<string, { color: string; bg: string; label: string }> = {
  queued: { color: "#B45309", bg: "#FFFBEB", label: "Queued" },
  running: { color: "#2563EB", bg: "#EFF6FF", label: "Running" },
  succeeded: { color: "#059669", bg: "#ECFDF5", label: "Succeeded" },
  failed: { color: "#DC2626", bg: "#FEF2F2", label: "Failed" },
  cancelled: { color: "#78716C", bg: "#F5F5F4", label: "Cancelled" },
};

export function RunsTable({
  runs,
  selectedRun,
  onSelectRun,
  filter,
  onFilterChange,
  emptyStateText,
}: RunsTableProps) {
  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <div className={styles.titleArea}>
          <h1 className={styles.title}>Workflow History</h1>
          <p className={styles.subtitle}>Monitor and inspect workflow executions</p>
        </div>
        <div className={styles.filters}>
          <button
            className={`${styles.filterBtn} ${filter === "all" ? styles.filterBtnActive : ""}`}
            onClick={() => onFilterChange("all")}
          >
            All
          </button>
          <button
            className={`${styles.filterBtn} ${filter === "succeeded" ? styles.filterBtnActive : ""}`}
            onClick={() => onFilterChange("succeeded")}
          >
            Succeeded
          </button>
          <button
            className={`${styles.filterBtn} ${filter === "failed" ? styles.filterBtnActive : ""}`}
            onClick={() => onFilterChange("failed")}
          >
            Failed
          </button>
        </div>
      </div>

      <div className={styles.table}>
        <div className={styles.tableHead}>
          <span className={styles.th} style={{ width: 180 }}>Workflow</span>
          <span className={styles.th} style={{ width: 140 }}>Source</span>
          <span className={styles.th} style={{ width: 110 }}>Engine</span>
          <span className={styles.th} style={{ width: 80 }}>Trigger</span>
          <span className={styles.th} style={{ width: 100 }}>Status</span>
          <span className={styles.th} style={{ width: 80 }}>Duration</span>
          <span className={styles.th} style={{ flex: 1 }}>Run time</span>
        </div>
        {runs.length === 0 && (
          <div className={styles.emptyState}>{emptyStateText || "No runs found."}</div>
        )}
        {runs.map((run) => {
          const status = STATUS_COLORS[run.status] || STATUS_COLORS.failed;
          return (
            <div
              key={run.id}
              className={`${styles.row} ${run.id === selectedRun ? styles.rowSelected : ""}`}
              onClick={() => onSelectRun(run.id)}
            >
              <span className={styles.cellName} style={{ width: 180 }}>
                {run.workflow}
              </span>
              <span className={styles.cell} style={{ width: 140 }}>{run.source}</span>
              <span className={styles.cell} style={{ width: 110 }}>
                {run.engine === "deterministic" ? "Deterministic" : "Semantic"}
              </span>
              <span className={styles.cell} style={{ width: 80 }}>{run.trigger}</span>
              <span style={{ width: 100 }}>
                <span
                  className={styles.statusBadge}
                  style={{ color: status.color, background: status.bg }}
                >
                  <Circle size={6} fill={status.color} color={status.color} />
                  {status.label}
                </span>
              </span>
              <span className={styles.cellMono} style={{ width: 80 }}>{run.duration}</span>
              <span className={styles.cellMuted} style={{ flex: 1 }}>{run.time}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

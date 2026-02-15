"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Circle,
  CheckCircle,
  ExternalLink,
  LoaderCircle,
  XCircle,
} from "lucide-react";

import type { RunData } from "./RunsPage";
import styles from "./RunDetailPanel.module.css";

type RunDetailPanelProps = {
  run?: RunData;
};

type RunStepDetail = {
  stepId: string;
  type: string;
  label: string;
  status: "pending" | "running" | "succeeded" | "failed" | "skipped";
  startedAt: string | null;
  completedAt: string | null;
  selector: string | null;
  tabId: number | null;
  error: string | null;
};

type RunDetailResponse = {
  id: string;
  processId: string;
  workflow: string;
  source: string;
  engine: "deterministic" | "semantic";
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  sessionId: string | null;
  sessionUrl: string | null;
  errorSummary: string | null;
  steps: RunStepDetail[];
  logs: string[];
};

const STATUS_LABELS: Record<string, { color: string; bg: string; label: string }> = {
  queued: { color: "#B45309", bg: "#FFFBEB", label: "Queued" },
  running: { color: "#2563EB", bg: "#EFF6FF", label: "Running" },
  succeeded: { color: "#059669", bg: "#ECFDF5", label: "Succeeded" },
  failed: { color: "#DC2626", bg: "#FEF2F2", label: "Failed" },
  cancelled: { color: "#78716C", bg: "#F5F5F4", label: "Cancelled" },
};

function formatDurationMs(durationMs: number | null) {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs)) return "-";
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  return `${minutes}m ${seconds}s`;
}

function StepStatusIcon({ status }: { status: RunStepDetail["status"] }) {
  if (status === "succeeded") return <CheckCircle size={16} color="#059669" />;
  if (status === "failed") return <XCircle size={16} color="#DC2626" />;
  if (status === "running") return <LoaderCircle size={16} color="#2563EB" className={styles.spinner} />;
  if (status === "skipped") return <Circle size={16} color="#9CA3AF" />;
  return <Circle size={16} color="#78716C" />;
}

export function RunDetailPanel({ run }: RunDetailPanelProps) {
  const [detail, setDetail] = useState<RunDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!run?.id) {
      setDetail(null);
      setLoadError(null);
      return;
    }

    const loadDetail = async () => {
      setLoading(true);
      setLoadError(null);

      try {
        const response = await fetch(`/api/runs/${encodeURIComponent(run.id)}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(`Failed to load run detail (${response.status})`);
        }
        const body = (await response.json()) as RunDetailResponse;
        if (cancelled) return;
        setDetail(body);
      } catch (error) {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : "Unable to load run detail.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadDetail();
    return () => {
      cancelled = true;
    };
  }, [run?.id]);

  if (!run) {
    return (
      <div className={styles.panel}>
        <div className={styles.emptyState}>Select a run to inspect details.</div>
      </div>
    );
  }

  const source = detail ?? run;
  const status = STATUS_LABELS[source.status] || STATUS_LABELS.failed;
  const stepRows = detail?.steps ?? [];
  const failedStep = stepRows.find((step) => step.status === "failed");

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <span className={styles.title}>Run Details</span>
      </div>

      <div className={styles.divider} />

      <div className={styles.meta}>
        <div className={styles.metaRow}>
          <span className={styles.metaLabel}>Workflow</span>
          <span className={styles.metaValue}>{source.workflow}</span>
        </div>
        <div className={styles.metaRow}>
          <span className={styles.metaLabel}>Engine</span>
          <span className={styles.metaValue}>
            {source.engine === "deterministic" ? "Deterministic" : "Semantic"}
          </span>
        </div>
        <div className={styles.metaRow}>
          <span className={styles.metaLabel}>Session ID</span>
          <span className={styles.metaValueMono}>{source.sessionId || "Not started"}</span>
        </div>
        <div className={styles.metaRow}>
          <span className={styles.metaLabel}>Duration</span>
          <span className={styles.metaValue}>
            {detail ? formatDurationMs(detail.durationMs) : run.duration}
          </span>
        </div>
        <div className={styles.metaRow}>
          <span className={styles.metaLabel}>Status</span>
          <span className={styles.statusBadge} style={{ color: status.color, background: status.bg }}>
            <Circle size={6} fill={status.color} color={status.color} />
            {status.label}
          </span>
        </div>
        {source.errorSummary && (
          <div className={styles.metaRow}>
            <span className={styles.metaLabel}>Error</span>
            <span className={styles.metaValue}>{source.errorSummary}</span>
          </div>
        )}
        {source.sessionUrl && (
          <div className={styles.metaRow}>
            <span className={styles.metaLabel}>Session</span>
            <a
              href={source.sessionUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.metaLink}
            >
              Open Browserbase session
            </a>
          </div>
        )}
      </div>

      <div className={styles.divider} />

      <span className={styles.sectionLabel}>EXECUTION STEPS</span>

      {loading && <div className={styles.emptyState}>Loading run execution detail...</div>}
      {loadError && <div className={styles.emptyState}>{loadError}</div>}

      {!loading && !loadError && (
        <div className={styles.steps}>
          {stepRows.map((step) => (
            <div key={step.stepId} className={styles.stepRow}>
              <StepStatusIcon status={step.status} />
              <span className={styles.stepLabel}>
                {step.label}
                {step.error ? ` — ${step.error}` : ""}
              </span>
            </div>
          ))}

          {stepRows.length === 0 &&
            run.steps.map((step, index) => (
              <div key={`${run.id}-${index}`} className={styles.stepRow}>
                <Circle size={16} color="#78716C" />
                <span className={styles.stepLabel}>{step}</span>
              </div>
            ))}

          {stepRows.length === 0 && run.steps.length === 0 && (
            <div className={styles.stepRow}>
              <XCircle size={16} color="#DC2626" />
              <span className={styles.stepLabel}>No captured step preview available.</span>
            </div>
          )}
        </div>
      )}

      {failedStep && (
        <>
          <div className={styles.divider} />
          <div className={styles.emptyState}>
            Failed at: {failedStep.label}
            {failedStep.error ? ` (${failedStep.error})` : ""}
          </div>
        </>
      )}

      <div className={styles.divider} />

      <Link href={`/studio/${encodeURIComponent(run.processId)}`} className={styles.openStudio}>
        <ExternalLink size={14} />
        <span>Open in Studio</span>
      </Link>
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import { AppHeader } from "../ui/AppHeader";
import { RunsTable } from "./RunsTable";
import { RunDetailPanel } from "./RunDetailPanel";
import { formatRelativeTime } from "@/lib/process-presenter";
import styles from "./RunsPage.module.css";

export type RunData = {
  id: string;
  processId: string;
  workflow: string;
  source: string;
  engine: "deterministic" | "semantic";
  trigger: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  duration: string;
  time: string;
  sessionId: string | null;
  sessionUrl: string | null;
  errorSummary: string | null;
  steps: string[];
};

type RunSummary = {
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
  stepPreview: string[];
};

type RunListResponse = {
  runs?: RunSummary[];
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

function mapSummaryToRun(summary: RunSummary): RunData {
  const timestamp = summary.completedAt || summary.startedAt || new Date().toISOString();
  return {
    id: summary.id,
    processId: summary.processId,
    workflow: summary.workflow,
    source: summary.source,
    engine: summary.engine,
    trigger: "Manual",
    status: summary.status,
    duration: formatDurationMs(summary.durationMs),
    time: formatRelativeTime(timestamp),
    sessionId: summary.sessionId,
    sessionUrl: summary.sessionUrl,
    errorSummary: summary.errorSummary,
    steps: Array.isArray(summary.stepPreview) ? summary.stepPreview : [],
  };
}

export function RunsPage() {
  const [runs, setRuns] = useState<RunData[]>([]);
  const [selectedRun, setSelectedRun] = useState<string>("");
  const [filter, setFilter] = useState<"all" | "succeeded" | "failed">("all");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let canceled = false;

    const loadRuns = async () => {
      setIsLoading(true);
      setLoadError(null);

      try {
        const response = await fetch("/api/runs?limit=100", { cache: "no-store" });
        if (!response.ok) {
          throw new Error(`Failed to fetch runs (${response.status})`);
        }
        const body = (await response.json()) as RunListResponse;
        if (canceled) return;

        const nextRuns = Array.isArray(body.runs)
          ? body.runs.map(mapSummaryToRun)
          : [];
        setRuns(nextRuns);
      } catch (error) {
        if (canceled) return;
        setLoadError(error instanceof Error ? error.message : "Unable to load run history.");
      } finally {
        if (!canceled) {
          setIsLoading(false);
        }
      }
    };

    void loadRuns();

    return () => {
      canceled = true;
    };
  }, []);

  const filteredRuns = useMemo(() => runs.filter((run) => {
    if (filter === "all") return true;
    return run.status === filter;
  }), [runs, filter]);

  useEffect(() => {
    if (filteredRuns.length === 0) {
      if (selectedRun) setSelectedRun("");
      return;
    }

    if (!filteredRuns.some((run) => run.id === selectedRun)) {
      setSelectedRun(filteredRuns[0].id);
    }
  }, [filteredRuns, selectedRun]);

  const activeRun = filteredRuns.find((run) => run.id === selectedRun);
  const emptyStateText = loadError
    ? loadError
    : isLoading
      ? "Loading run history..."
      : "No runs yet. Execute a workflow to see runs here.";

  return (
    <div className={styles.page}>
      <AppHeader activeNav="runs" />
      <div className={styles.body}>
        <RunsTable
          runs={filteredRuns}
          selectedRun={selectedRun}
          onSelectRun={setSelectedRun}
          filter={filter}
          onFilterChange={setFilter}
          emptyStateText={emptyStateText}
        />
        <RunDetailPanel run={activeRun} />
      </div>
    </div>
  );
}

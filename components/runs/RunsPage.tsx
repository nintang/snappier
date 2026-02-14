"use client";

import { useState } from "react";
import { AppHeader } from "../ui/AppHeader";
import { RunsTable } from "./RunsTable";
import { RunDetailPanel } from "./RunDetailPanel";
import styles from "./RunsPage.module.css";

export type RunData = {
  id: string;
  workflow: string;
  source: string;
  trigger: string;
  status: "succeeded" | "failed" | "cancelled";
  duration: string;
  time: string;
};

const MOCK_RUNS: RunData[] = [
  {
    id: "r1",
    workflow: "Invoice Processing Bot",
    source: "gmail-invoice-flow",
    trigger: "Manual",
    status: "succeeded",
    duration: "1m 24s",
    time: "2 min ago",
  },
  {
    id: "r2",
    workflow: "Lead Routing Pipeline",
    source: "crm-lead-capture",
    trigger: "Manual",
    status: "failed",
    duration: "0m 38s",
    time: "15 min ago",
  },
  {
    id: "r3",
    workflow: "Invoice Processing Bot",
    source: "gmail-invoice-flow",
    trigger: "Manual",
    status: "succeeded",
    duration: "2m 05s",
    time: "1 hour ago",
  },
  {
    id: "r4",
    workflow: "Slack Notification Bot",
    source: "slack-onboarding",
    trigger: "Manual",
    status: "cancelled",
    duration: "3m 12s",
    time: "3 hours ago",
  },
];

export function RunsPage() {
  const [selectedRun, setSelectedRun] = useState<string>("r1");
  const [filter, setFilter] = useState<"all" | "succeeded" | "failed">("all");

  const filteredRuns = MOCK_RUNS.filter((run) => {
    if (filter === "all") return true;
    return run.status === filter;
  });

  const activeRun = MOCK_RUNS.find((r) => r.id === selectedRun);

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
        />
        <RunDetailPanel run={activeRun} />
      </div>
    </div>
  );
}

"use client";

import Link from "next/link";
import { Sparkles, Video, Upload } from "lucide-react";
import { AppHeader } from "../ui/AppHeader";
import { WorkflowCard } from "./WorkflowCard";
import { RecordingItem } from "./RecordingItem";
import styles from "./Dashboard.module.css";

const WORKFLOWS = [
  {
    id: "invoice-bot",
    name: "Invoice Processing Bot",
    description: "Gmail → Extract PDF → Google Sheets",
    icon: "file-text" as const,
    iconColor: "#E86A33",
    iconBg: "#FFF3EC",
    status: "active" as const,
    time: "2 hours ago",
  },
  {
    id: "lead-routing",
    name: "Lead Routing Pipeline",
    description: "CRM → Slack notify → Assign rep",
    icon: "users" as const,
    iconColor: "#3B82F6",
    iconBg: "#EFF6FF",
    status: "draft" as const,
    time: "Yesterday",
  },
  {
    id: "slack-bot",
    name: "Slack Notification Bot",
    description: "Monitor channel → Filter → DM summary",
    icon: "message-square" as const,
    iconColor: "#8B5CF6",
    iconBg: "#F5F3FF",
    status: "active" as const,
    time: "3 days ago",
  },
];

const RECORDINGS = [
  {
    id: "rec1",
    name: "gmail-invoice-flow.webm",
    meta: "3:42 · Processing complete",
    metaColor: undefined,
    statusColor: "#10B981",
  },
  {
    id: "rec2",
    name: "crm-lead-capture.webm",
    meta: "1:58 · Analyzing...",
    metaColor: "#D97706",
    statusColor: "#F59E0B",
  },
  {
    id: "rec3",
    name: "slack-onboarding.webm",
    meta: "5:12 · Processing complete",
    metaColor: undefined,
    statusColor: "#10B981",
  },
  {
    id: "rec4",
    name: "sheets-data-entry.webm",
    meta: "2:30 · Queued",
    metaColor: "#78716C",
    statusColor: "#D6D3D1",
  },
];

export function Dashboard() {
  return (
    <div className={styles.page}>
      <AppHeader activeNav="dashboard" />

      <section className={styles.hero}>
        <div className={styles.heroLabel}>
          <Sparkles size={14} />
          <span>AI-Powered Capture</span>
        </div>
        <h1 className={styles.heroTitle}>What would you like to automate?</h1>
        <p className={styles.heroSub}>
          Record a workflow in your browser or upload a recording to get started.
        </p>
        <div className={styles.ctaRow}>
          <button className={styles.ctaPrimary}>
            <Video size={16} />
            <span>Record in Chrome</span>
          </button>
          <button className={styles.ctaSecondary}>
            <Upload size={16} />
            <span>Upload Recording</span>
          </button>
        </div>
      </section>

      <section className={styles.content}>
        <div className={styles.workflowsSection}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Recent Workflows</h2>
            <Link href="/runs" className={styles.viewAll}>
              View all →
            </Link>
          </div>
          <div className={styles.workflowGrid}>
            {WORKFLOWS.map((wf) => (
              <WorkflowCard key={wf.id} {...wf} />
            ))}
          </div>
        </div>

        <div className={styles.recordingsSection}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Recent Recordings</h2>
            <Link href="#" className={styles.viewAll}>
              View all →
            </Link>
          </div>
          <div className={styles.recordingsList}>
            {RECORDINGS.map((rec) => (
              <RecordingItem key={rec.id} {...rec} />
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

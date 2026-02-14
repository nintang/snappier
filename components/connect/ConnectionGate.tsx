"use client";

import { useRouter } from "next/navigation";
import { Plug, Info } from "lucide-react";
import { AppHeader } from "../ui/AppHeader";
import { ToolCard } from "./ToolCard";
import styles from "./ConnectionGate.module.css";

const TOOLS = [
  {
    id: "gmail",
    name: "Gmail",
    category: "Email",
    description: "Read emails, find invoices, extract attachments",
    icon: "📧",
    connected: true,
  },
  {
    id: "sheets",
    name: "Google Sheets",
    category: "Data",
    description: "Database · Row creation · Data lookup",
    icon: "📊",
    connected: true,
  },
  {
    id: "xero",
    name: "Xero",
    category: "Finance",
    description: "Accounting tool. Create invoices, reconcile",
    icon: "📘",
    connected: false,
  },
];

type ConnectionGateProps = {
  workflowId: string;
};

export function ConnectionGate({ workflowId }: ConnectionGateProps) {
  const router = useRouter();
  const connectedCount = TOOLS.filter((t) => t.connected).length;
  const allConnected = connectedCount === TOOLS.length;

  return (
    <div className={styles.page}>
      <AppHeader activeNav="dashboard" />

      <section className={styles.body}>
        <div className={styles.stepBadge}>
          <Plug size={14} />
          <span>Connection Setup</span>
        </div>

        <h1 className={styles.title}>Connect your tools</h1>
        <p className={styles.subtitle}>
          We detected {TOOLS.length} tools used in your recording. Connect them to enable automated
          execution.
        </p>

        <div className={styles.progressRow}>
          <span className={styles.progressLabel}>
            {connectedCount} of {TOOLS.length} connected
          </span>
          <div className={styles.progressBarBg}>
            <div
              className={styles.progressBarFill}
              style={{ width: `${(connectedCount / TOOLS.length) * 100}%` }}
            />
          </div>
        </div>

        <div className={styles.toolCards}>
          {TOOLS.map((tool) => (
            <ToolCard key={tool.id} {...tool} />
          ))}
        </div>

        <div className={styles.ctaArea}>
          <button
            className={allConnected ? styles.ctaPrimary : styles.ctaDisabled}
            disabled={!allConnected}
            onClick={() => router.push(`/studio/${workflowId}`)}
          >
            Continue to Studio
          </button>
          {!allConnected && (
            <span className={styles.disabledHint}>
              Connect all required tools to continue
            </span>
          )}
        </div>

        <div className={styles.divider} />

        <div className={styles.footerNote}>
          <Info size={14} />
          <span>You can manage connections anytime in Settings → Integrations</span>
        </div>
      </section>
    </div>
  );
}

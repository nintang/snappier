"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plug, Info } from "lucide-react";
import { AppHeader } from "../ui/AppHeader";
import { ToolCard } from "./ToolCard";
import type { ProcessPayload } from "@/lib/process-store";
import { detectToolsFromProcess, getConnectionStorageKey } from "@/lib/process-presenter";
import styles from "./ConnectionGate.module.css";

type ConnectionGateProps = {
  workflowId: string;
};

type LoadState = "loading" | "ready" | "error";

function parseConnectionMap(raw: string | null) {
  if (!raw) return {} as Record<string, boolean>;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => [key, Boolean(value)])
    );
  } catch {
    return {} as Record<string, boolean>;
  }
}

export function ConnectionGate({ workflowId }: ConnectionGateProps) {
  const router = useRouter();
  const [processData, setProcessData] = useState<ProcessPayload | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connections, setConnections] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let canceled = false;

    const loadProcess = async () => {
      setLoadState("loading");
      setLoadError(null);

      try {
        const response = await fetch(`/api/process/${encodeURIComponent(workflowId)}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(`Failed to load recording (${response.status})`);
        }

        const payload = (await response.json()) as ProcessPayload;
        if (canceled) return;

        setProcessData(payload);
        setLoadState("ready");
      } catch (error) {
        if (canceled) return;
        setLoadState("error");
        setLoadError(error instanceof Error ? error.message : "Unable to load recording.");
      }
    };

    void loadProcess();

    return () => {
      canceled = true;
    };
  }, [workflowId]);

  const tools = useMemo(() => {
    if (!processData) return [];
    return detectToolsFromProcess(processData);
  }, [processData]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const key = getConnectionStorageKey(workflowId);
    const persisted = parseConnectionMap(window.localStorage.getItem(key));
    const next: Record<string, boolean> = {};

    for (const tool of tools) {
      next[tool.id] = Boolean(persisted[tool.id]);
    }

    setConnections(next);
  }, [workflowId, tools]);

  useEffect(() => {
    if (typeof window === "undefined" || tools.length === 0) return;
    const key = getConnectionStorageKey(workflowId);
    window.localStorage.setItem(key, JSON.stringify(connections));
  }, [workflowId, tools.length, connections]);

  const connectedCount = tools.reduce((count, tool) => count + (connections[tool.id] ? 1 : 0), 0);
  const allConnected = tools.length === 0 || connectedCount === tools.length;

  const handleConnect = (toolId: string) => {
    setConnections((current) => ({ ...current, [toolId]: true }));
  };

  return (
    <div className={styles.page}>
      <AppHeader activeNav="start" />

      <section className={styles.body}>
        <div className={styles.stepBadge}>
          <Plug size={14} />
          <span>Connection Setup</span>
        </div>

        <h1 className={styles.title}>Connect your tools</h1>
        <p className={styles.subtitle}>
          We detected {tools.length} tools used in your recording. Connect them to enable automated
          execution in studio.
        </p>

        {loadState === "loading" && <p className={styles.statusText}>Loading detected tools...</p>}
        {loadState === "error" && (
          <p className={styles.statusTextError}>{loadError || "Unable to load workflow tools."}</p>
        )}

        {loadState === "ready" && (
          <div className={styles.progressRow}>
            <span className={styles.progressLabel}>
              {connectedCount} of {tools.length} connected
            </span>
            <div className={styles.progressBarBg}>
              <div
                className={styles.progressBarFill}
                style={{ width: tools.length === 0 ? "100%" : `${(connectedCount / tools.length) * 100}%` }}
              />
            </div>
          </div>
        )}

        <div className={styles.toolCards}>
          {tools.map((tool) => (
            <ToolCard
              key={tool.id}
              {...tool}
              connected={Boolean(connections[tool.id])}
              onConnect={handleConnect}
              connectDisabled={loadState !== "ready"}
            />
          ))}
          {loadState === "ready" && tools.length === 0 && (
            <div className={styles.emptyTools}>
              No specific tool integrations were detected. You can continue directly to Studio.
            </div>
          )}
        </div>

        <div className={styles.ctaArea}>
          <button
            className={allConnected ? styles.ctaPrimary : styles.ctaDisabled}
            disabled={!allConnected || loadState !== "ready"}
            onClick={() => router.push(`/studio/${encodeURIComponent(workflowId)}`)}
          >
            Continue to Studio
          </button>
          {!allConnected && loadState === "ready" && (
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

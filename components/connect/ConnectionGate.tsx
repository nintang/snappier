"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Grid3x3,
  Info,
  List,
  Search,
  Sparkles,
} from "lucide-react";

import type { DetectedTool } from "@/lib/process-presenter";
import { ToolCard } from "./ToolCard";
import styles from "./ConnectionGate.module.css";

type ConnectionGateProps = {
  workflowId: string;
  globalMode?: boolean;
};

type LoadState = "loading" | "ready" | "error";

type ToolkitItem = {
  slug: string;
  name: string;
  category: string;
  description: string;
  logo: string;
};

type IntegrationTool = {
  slug: string;
  name: string;
  category: string;
  description: string;
  logo: string;
  required: boolean;
  connected: boolean;
};

type CategoryTab = {
  id: string;
  label: string;
  count: number;
};

function normalizeCategory(value: string) {
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return normalized || "other";
}

function prettifyCategory(category: string) {
  if (!category) return "Other";
  return category
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function ConnectionGate({ workflowId, globalMode = false }: ConnectionGateProps) {
  const router = useRouter();
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadWarning, setLoadWarning] = useState<string | null>(null);

  const [toolkits, setToolkits] = useState<ToolkitItem[]>([]);
  const [detectedTools, setDetectedTools] = useState<DetectedTool[]>([]);
  const [connectedSlugs, setConnectedSlugs] = useState<Set<string>>(new Set());

  const [searchValue, setSearchValue] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [connecting, setConnecting] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"grid" | "list">("list");
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 12;

  const loadIntegrations = useCallback(async () => {
    setLoadState("loading");
    setLoadError(null);
    setLoadWarning(null);

    const warnings: string[] = [];
    let loadedAny = false;

    try {
      const [toolkitsRes, connectionsRes, detectedRes] = await Promise.all([
        fetch("/api/toolkits", { cache: "no-store" }),
        fetch("/api/connections/all", { cache: "no-store" }),
        globalMode
          ? Promise.resolve(undefined)
          : fetch(`/api/process/${encodeURIComponent(workflowId)}/detected-tools`, {
              cache: "no-store",
            }),
      ]) as [Response, Response, Response | undefined];

      if (toolkitsRes.ok) {
        const body = (await toolkitsRes.json()) as { toolkits?: ToolkitItem[] };
        setToolkits(Array.isArray(body.toolkits) ? body.toolkits : []);
        loadedAny = true;
      } else {
        warnings.push("Unable to load toolkit catalog from Composio.");
        setToolkits([]);
      }

      if (connectionsRes.ok) {
        const body = (await connectionsRes.json()) as { connected?: string[] };
        const connected = Array.isArray(body.connected) ? body.connected : [];
        setConnectedSlugs(new Set(connected));
      } else {
        warnings.push("Unable to verify connection status right now.");
        setConnectedSlugs(new Set());
      }

      if (!detectedRes) {
        setDetectedTools([]);
      } else if (detectedRes.ok) {
        const body = (await detectedRes.json()) as { tools?: DetectedTool[] };
        const tools = Array.isArray(body.tools) ? body.tools : [];
        setDetectedTools(tools);
        loadedAny = true;
      } else if (detectedRes.status === 404) {
        warnings.push("Recording not found. Showing your global integrations instead.");
        setDetectedTools([]);
      } else {
        warnings.push("Unable to load tools detected from this recording.");
        setDetectedTools([]);
      }

      if (!loadedAny) {
        setLoadState("error");
        setLoadError(warnings[0] ?? "Unable to load integrations.");
        return;
      }

      setLoadState("ready");
      setLoadWarning(warnings[0] ?? null);
    } catch (error) {
      setLoadState("error");
      setLoadError(error instanceof Error ? error.message : "Unable to load integrations.");
    }
  }, [globalMode, workflowId]);

  useEffect(() => {
    void loadIntegrations();
  }, [loadIntegrations]);

  const requiredToolSlugs = useMemo(
    () => new Set(detectedTools.map((tool) => tool.id)),
    [detectedTools],
  );

  const allTools = useMemo<IntegrationTool[]>(() => {
    const merged = new Map<string, IntegrationTool>();

    for (const toolkit of toolkits) {
      merged.set(toolkit.slug, {
        slug: toolkit.slug,
        name: toolkit.name,
        category: toolkit.category || "Other",
        description: toolkit.description || "",
        logo: toolkit.logo,
        required: requiredToolSlugs.has(toolkit.slug),
        connected: connectedSlugs.has(toolkit.slug),
      });
    }

    for (const detected of detectedTools) {
      if (merged.has(detected.id)) {
        const existing = merged.get(detected.id);
        if (!existing) continue;
        merged.set(detected.id, {
          ...existing,
          required: true,
          description: existing.description || detected.description || "",
          category: existing.category || detected.category || "Other",
          logo: existing.logo || detected.logo || "",
        });
        continue;
      }

      merged.set(detected.id, {
        slug: detected.id,
        name: detected.name,
        category: detected.category || "Other",
        description: detected.description || "",
        logo: detected.logo || "",
        required: true,
        connected: connectedSlugs.has(detected.id),
      });
    }

    return Array.from(merged.values()).sort((a, b) => {
      if (a.required !== b.required) return a.required ? -1 : 1;
      if (a.connected !== b.connected) return a.connected ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [connectedSlugs, detectedTools, requiredToolSlugs, toolkits]);

  const categoryTabs = useMemo<CategoryTab[]>(() => {
    const counts = new Map<string, CategoryTab>();

    for (const tool of allTools) {
      const key = normalizeCategory(tool.category);
      const existing = counts.get(key);

      if (existing) {
        existing.count += 1;
        continue;
      }

      counts.set(key, {
        id: key,
        label: prettifyCategory(tool.category || "Other"),
        count: 1,
      });
    }

    const ordered = Array.from(counts.values()).sort((a, b) => b.count - a.count);
    return [{ id: "all", label: "All tools", count: allTools.length }, ...ordered];
  }, [allTools]);

  useEffect(() => {
    if (selectedCategory === "all") return;
    const exists = categoryTabs.some((tab) => tab.id === selectedCategory);
    if (!exists) {
      setSelectedCategory("all");
    }
  }, [categoryTabs, selectedCategory]);

  const filteredTools = useMemo(() => {
    const query = searchValue.trim().toLowerCase();

    const filtered = allTools.filter((tool) => {
      const matchesQuery =
        query.length === 0 ||
        tool.name.toLowerCase().includes(query) ||
        tool.description.toLowerCase().includes(query) ||
        tool.category.toLowerCase().includes(query);

      const matchesCategory =
        selectedCategory === "all" || normalizeCategory(tool.category) === selectedCategory;

      return matchesQuery && matchesCategory;
    });

    // Reset to page 1 when filters change
    setCurrentPage(1);
    return filtered;
  }, [allTools, searchValue, selectedCategory]);

  const prioritizedRequiredTools = useMemo(
    () =>
      filteredTools
        .filter((tool) => tool.required)
        .sort((a, b) => {
          if (a.connected !== b.connected) return a.connected ? 1 : -1;
          return a.name.localeCompare(b.name);
        }),
    [filteredTools],
  );

  const connectedTools = useMemo(
    () => filteredTools.filter((tool) => tool.connected && (globalMode || !tool.required)),
    [filteredTools, globalMode],
  );

  const availableTools = useMemo(
    () => filteredTools.filter((tool) => !tool.connected && (globalMode || !tool.required)),
    [filteredTools, globalMode],
  );

  const paginateTools = (tools: IntegrationTool[]) => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    return tools.slice(startIndex, endIndex);
  };

  const getTotalPages = (toolCount: number) => Math.ceil(toolCount / itemsPerPage);

  const connectedCount = useMemo(
    () => allTools.reduce((count, tool) => count + (tool.connected ? 1 : 0), 0),
    [allTools],
  );

  const requiredTotal = useMemo(
    () => allTools.reduce((count, tool) => count + (tool.required ? 1 : 0), 0),
    [allTools],
  );

  const requiredConnected = useMemo(
    () => allTools.reduce((count, tool) => count + (tool.required && tool.connected ? 1 : 0), 0),
    [allTools],
  );

  const allRequiredConnected = requiredTotal === 0 || requiredConnected === requiredTotal;

  const handleConnect = async (toolId: string) => {
    setConnecting(toolId);

    try {
      const returnTo = `${window.location.pathname}${window.location.search}`;

      const res = await fetch("/api/connections/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolId,
          returnTo,
        }),
      });

      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Failed to initiate connection");
      }

      const data = (await res.json()) as { redirectUrl: string };
      window.location.href = data.redirectUrl;
    } catch (error) {
      console.error("[ConnectionGate] connect error:", error);
      setLoadWarning(
        error instanceof Error ? error.message : "Unable to start connection flow.",
      );
      setConnecting(null);
    }
  };

  const handleDisconnect = async (toolId: string) => {
    setDisconnecting(toolId);

    try {
      const res = await fetch("/api/connections/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolId }),
      });

      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error ?? "Failed to disconnect integration");
      }

      setConnectedSlugs((prev) => {
        const next = new Set(prev);
        next.delete(toolId);
        return next;
      });
      setLoadWarning(`Disconnected ${toolId}.`);
    } catch (error) {
      console.error("[ConnectionGate] disconnect error:", error);
      setLoadWarning(
        error instanceof Error ? error.message : "Unable to disconnect integration.",
      );
    } finally {
      setDisconnecting(null);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <Link href="/start" className={styles.logoArea}>
            <div className={styles.logoMark}>
              <Sparkles size={16} />
            </div>
            <span className={styles.logoText}>Workflow Studio</span>
          </Link>

          <nav className={styles.nav}>
            <Link href="/start" className={styles.navLink}>Dashboard</Link>
            {!globalMode && (
              <Link
                href={`/studio/${encodeURIComponent(workflowId)}`}
                className={styles.navLink}
              >
                Studio
              </Link>
            )}
            <Link href="/runs" className={styles.navLink}>Runs</Link>
            <span className={`${styles.navLink} ${styles.navLinkActive}`}>Connections</span>
          </nav>
        </div>

        <div className={styles.headerRight}>
          <Search size={16} className={styles.headerIcon} />
          <Bell size={16} className={styles.headerIcon} />
          <div className={styles.avatar}>DN</div>
        </div>
      </header>

      <main className={styles.main}>
        <section className={styles.hero}>
          <h1 className={styles.heroTitle}>Connect Your Tools</h1>
          <p className={styles.heroSubtitle}>
            Connect Gmail, Slack, and 50+ apps to automate your workflows in seconds.
          </p>

          <div className={styles.searchRow}>
            <label className={styles.searchField}>
              <Search size={18} />
              <input
                type="search"
                value={searchValue}
                onChange={(event) => setSearchValue(event.target.value)}
                placeholder="Search tools..."
                aria-label="Search integrations"
              />
            </label>

            <div className={styles.viewToggle}>
              <button
                type="button"
                className={`${styles.viewButton} ${viewMode === "list" ? styles.viewButtonActive : ""}`}
                onClick={() => setViewMode("list")}
                aria-label="List view"
              >
                <List size={16} />
              </button>
              <button
                type="button"
                className={`${styles.viewButton} ${viewMode === "grid" ? styles.viewButtonActive : ""}`}
                onClick={() => setViewMode("grid")}
                aria-label="Grid view"
              >
                <Grid3x3 size={16} />
              </button>
            </div>
          </div>
        </section>

        <section className={styles.contentArea}>
          {loadState === "loading" && (
            <div className={styles.statusPanel}>Loading integrations...</div>
          )}

          {loadState === "error" && (
            <div className={styles.statusPanelError}>
              <p>{loadError || "Unable to load integrations."}</p>
              <button type="button" className={styles.retryButton} onClick={() => void loadIntegrations()}>
                Retry
              </button>
            </div>
          )}

          {loadState === "ready" && (
            <>
              {loadWarning && (
                <div className={styles.warningPanel}>
                  <Info size={14} />
                  <span>{loadWarning}</span>
                </div>
              )}

              {connectedCount > 0 && (
                <div className={styles.statsSimple}>
                  <span className={styles.statChip}>
                    <span className={styles.statDotConnected} />
                    {connectedCount} Connected
                  </span>
                </div>
              )}

              {!globalMode && (
                <div className={styles.workflowCtaRow}>
                  <span className={styles.workflowSummary}>
                    {requiredTotal > 0
                      ? `${requiredConnected}/${requiredTotal} required tool${requiredTotal === 1 ? "" : "s"} connected`
                      : "No required tools detected from this recording"}
                  </span>
                  <button
                    type="button"
                    className={allRequiredConnected ? styles.studioButton : styles.studioButtonDisabled}
                    disabled={!allRequiredConnected}
                    onClick={() => router.push(`/studio/${encodeURIComponent(workflowId)}`)}
                  >
                    Continue to Studio
                    <ChevronRight size={16} />
                  </button>
                </div>
              )}

              {!globalMode && requiredTotal > 0 && (
                <>
                  <section className={styles.section}>
                    <div className={styles.sectionHeader}>
                      <h2>Required for this workflow</h2>
                      <span>Prioritized</span>
                    </div>

                    {prioritizedRequiredTools.length > 0 ? (
                      <div className={viewMode === "grid" ? styles.grid : styles.list}>
                        {prioritizedRequiredTools.map((tool) => (
                          <ToolCard
                            key={tool.slug}
                            id={tool.slug}
                            name={tool.name}
                            category={tool.category}
                            description={tool.description}
                            logo={tool.logo}
                            connected={tool.connected}
                            required={true}
                            connectDisabled={!tool.connected && connecting === tool.slug}
                            disconnectDisabled={tool.connected && disconnecting === tool.slug}
                            onConnect={!tool.connected ? handleConnect : undefined}
                            onDisconnect={tool.connected ? handleDisconnect : undefined}
                            viewMode={viewMode}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className={styles.emptyState}>
                        No required tools match this filter.
                      </div>
                    )}
                  </section>

                  <div className={styles.divider} />
                </>
              )}

              {connectedTools.length > 0 && (
                <>
                  <section className={styles.section}>
                    <div className={styles.sectionHeader}>
                      <h2>Connected</h2>
                    </div>

                    <div className={viewMode === "grid" ? styles.grid : styles.list}>
                      {paginateTools(connectedTools).map((tool) => (
                        <ToolCard
                          key={tool.slug}
                          id={tool.slug}
                          name={tool.name}
                          category={tool.category}
                          description={tool.description}
                          logo={tool.logo}
                          connected={true}
                          required={tool.required}
                          disconnectDisabled={disconnecting === tool.slug}
                          onDisconnect={handleDisconnect}
                          viewMode={viewMode}
                        />
                      ))}
                    </div>
                    {getTotalPages(connectedTools.length) > 1 && (
                      <div className={styles.pagination}>
                        <button
                          type="button"
                          className={styles.pageButton}
                          onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                          disabled={currentPage === 1}
                        >
                          <ChevronLeft size={16} />
                        </button>
                        <span className={styles.pageInfo}>
                          Page {currentPage} of {getTotalPages(connectedTools.length)}
                        </span>
                        <button
                          type="button"
                          className={styles.pageButton}
                          onClick={() => setCurrentPage((p) => Math.min(getTotalPages(connectedTools.length), p + 1))}
                          disabled={currentPage === getTotalPages(connectedTools.length)}
                        >
                          <ChevronRight size={16} />
                        </button>
                      </div>
                    )}
                  </section>

                  <div className={styles.divider} />
                </>
              )}

              <section className={styles.section}>
                <div className={styles.sectionHeader}>
                  <h2>Available Tools</h2>
                </div>

                {availableTools.length > 0 ? (
                  <>
                    <div className={viewMode === "grid" ? styles.grid : styles.list}>
                      {paginateTools(availableTools).map((tool) => (
                        <ToolCard
                          key={tool.slug}
                          id={tool.slug}
                          name={tool.name}
                          category={tool.category}
                          description={tool.description}
                          logo={tool.logo}
                          connected={false}
                          required={tool.required}
                          connectDisabled={connecting === tool.slug}
                          onConnect={handleConnect}
                          viewMode={viewMode}
                        />
                      ))}
                    </div>
                    {getTotalPages(availableTools.length) > 1 && (
                      <div className={styles.pagination}>
                        <button
                          type="button"
                          className={styles.pageButton}
                          onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                          disabled={currentPage === 1}
                        >
                          <ChevronLeft size={16} />
                        </button>
                        <span className={styles.pageInfo}>
                          Page {currentPage} of {getTotalPages(availableTools.length)}
                        </span>
                        <button
                          type="button"
                          className={styles.pageButton}
                          onClick={() => setCurrentPage((p) => Math.min(getTotalPages(availableTools.length), p + 1))}
                          disabled={currentPage === getTotalPages(availableTools.length)}
                        >
                          <ChevronRight size={16} />
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className={styles.emptyState}>
                    No tools found. Try a different search.
                  </div>
                )}
              </section>

            </>
          )}
        </section>
      </main>
    </div>
  );
}

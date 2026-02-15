"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { motion } from "framer-motion";
import { Plug } from "lucide-react";
import styles from "./ConnectedApps.module.css";

const DEFAULT_ENTITY_ID = "default";

type ToolkitItem = {
  slug: string;
  name: string;
  category: string;
  description: string;
  logo: string;
};

type AppPillProps = {
  slug: string;
  name: string;
  logo: string;
  connected: boolean;
  connecting: boolean;
  onConnect: (slug: string) => void;
};

function AppPill({ slug, name, logo, connected, connecting, onConnect }: AppPillProps) {
  const [logoFailed, setLogoFailed] = useState(false);
  const showLogo = Boolean(logo) && !logoFailed;

  return (
    <button
      className={`${styles.app} ${connected ? styles.appConnected : ""} ${connecting ? styles.appConnecting : ""}`}
      onClick={() => !connected && onConnect(slug)}
      type="button"
    >
      <span className={styles.appLogo}>
        {showLogo ? (
          <Image
            className={styles.appLogoImage}
            src={logo}
            alt={`${name} logo`}
            width={18}
            height={18}
            loading="lazy"
            unoptimized
            onError={() => setLogoFailed(true)}
          />
        ) : (
          <Plug size={14} />
        )}
      </span>
      <span>{name}</span>
      <span
        className={`${styles.appStatus} ${connected ? styles.statusConnected : styles.statusDisconnected}`}
      />
    </button>
  );
}

export function ConnectedApps() {
  const [toolkits, setToolkits] = useState<ToolkitItem[]>([]);
  const [connectedSlugs, setConnectedSlugs] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);

  const fetchToolkitsAndStatuses = useCallback(async () => {
    try {
      const [toolkitsRes, statusRes] = await Promise.all([
        fetch("/api/toolkits", { cache: "no-store" }),
        fetch(`/api/connections/all?entityId=${encodeURIComponent(DEFAULT_ENTITY_ID)}`, { cache: "no-store" }),
      ]);

      if (toolkitsRes.ok) {
        const data = (await toolkitsRes.json()) as { toolkits: ToolkitItem[] };
        setToolkits(data.toolkits);
      }

      if (statusRes.ok) {
        const data = (await statusRes.json()) as { connected: string[] };
        setConnectedSlugs(new Set(data.connected));
      }
    } catch {
      // silent — pills just show as disconnected
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void fetchToolkitsAndStatuses();
  }, [fetchToolkitsAndStatuses]);

  const connectedCount = toolkits.filter((t) => connectedSlugs.has(t.slug)).length;

  const handleConnect = async (slug: string) => {
    setConnecting(slug);
    try {
      const callbackUrl = `${window.location.origin}/api/connections/callback?entityId=${encodeURIComponent(DEFAULT_ENTITY_ID)}&returnTo=${encodeURIComponent(window.location.pathname)}`;
      const res = await fetch("/api/connections/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolId: slug,
          entityId: DEFAULT_ENTITY_ID,
          redirectUrl: callbackUrl,
        }),
      });
      if (!res.ok) {
        setConnecting(null);
        return;
      }
      const data = (await res.json()) as { redirectUrl: string };
      window.location.href = data.redirectUrl;
    } catch {
      setConnecting(null);
    }
  };

  return (
    <>
      <motion.section
        className={styles.section}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.8, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <Plug size={14} className={styles.headerIcon} />
            <h2 className={styles.title}>Available Tools</h2>
          </div>
          {loaded && connectedCount > 0 && (
            <motion.span
              className={styles.countBadge}
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: 0.9, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            >
              {connectedCount} connected
            </motion.span>
          )}
        </div>
        <div className={styles.grid}>
          {toolkits.map((toolkit, index) => (
            <motion.div
              key={toolkit.slug}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                delay: 0.9 + index * 0.05,
                duration: 0.4,
                ease: [0.22, 1, 0.36, 1]
              }}
              style={{ display: 'contents' }}
            >
              <AppPill
                slug={toolkit.slug}
                name={toolkit.name}
                logo={toolkit.logo}
                connected={connectedSlugs.has(toolkit.slug)}
                connecting={connecting === toolkit.slug}
                onConnect={handleConnect}
              />
            </motion.div>
          ))}
        </div>
      </motion.section>
      <div className={styles.divider}>
        <div className={styles.dividerLine} />
      </div>
    </>
  );
}

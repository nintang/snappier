"use client";

import { useState } from "react";
import Image from "next/image";
import { Check, Plug, Unplug } from "lucide-react";
import styles from "./ToolCard.module.css";

type ToolCardProps = {
  id: string;
  name: string;
  category: string;
  description: string;
  logo?: string;
  connected: boolean;
  required: boolean;
  connectDisabled?: boolean;
  disconnectDisabled?: boolean;
  onConnect?: (toolId: string) => void | Promise<void>;
  onDisconnect?: (toolId: string) => void | Promise<void>;
  viewMode?: "grid" | "list";
};

export function ToolCard({
  id,
  name,
  category,
  description,
  logo,
  connected,
  required,
  connectDisabled = false,
  disconnectDisabled = false,
  onConnect,
  onDisconnect,
  viewMode = "grid",
}: ToolCardProps) {
  const [logoFailed, setLogoFailed] = useState(false);
  const showLogo = Boolean(logo) && !logoFailed;

  return (
    <article
      className={`${styles.card} ${viewMode === "list" ? styles.cardList : ""} ${connected ? styles.cardConnected : styles.cardAvailable} ${required ? styles.cardRequired : ""}`}
    >
      <div className={styles.topRow}>
        <span className={styles.logoWrap}>
          {showLogo ? (
            <Image
              className={styles.logoImage}
              src={logo ?? ""}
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

        <div className={styles.badges}>
          {connected && (
            <span className={styles.badgeConnected}>
              <Check size={12} />
              Connected
            </span>
          )}
          {required && <span className={styles.badgeRequired}>Required</span>}
        </div>
      </div>

      <div className={styles.copy}>
        <h3>{name}</h3>
        <p>{description || `Connect ${name} to automate actions in your workflow.`}</p>
      </div>

      <div className={styles.footer}>
        <span className={styles.category}>{category || "Other"}</span>
        {connected ? (
          <button
            className={styles.settingsButton}
            type="button"
            onClick={() => onDisconnect?.(id)}
            disabled={disconnectDisabled}
          >
            <Unplug size={12} />
            <span>{disconnectDisabled ? "Disconnecting..." : "Disconnect"}</span>
          </button>
        ) : (
          <button
            className={styles.connectButton}
            type="button"
            onClick={() => onConnect?.(id)}
            disabled={connectDisabled}
          >
            <Plug size={12} />
            <span>{connectDisabled ? "Connecting..." : "Connect"}</span>
          </button>
        )}
      </div>
    </article>
  );
}

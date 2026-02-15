"use client";

import { Check } from "lucide-react";
import styles from "./ConnectionGate.module.css";

type ToolCardProps = {
  id: string;
  name: string;
  category: string;
  description: string;
  icon: string;
  connected: boolean;
  onConnect?: (toolId: string) => void | Promise<void>;
  connectDisabled?: boolean;
};

export function ToolCard({
  id,
  name,
  category,
  description,
  icon,
  connected,
  onConnect,
  connectDisabled = false,
}: ToolCardProps) {
  return (
    <div className={`${styles.toolCard} ${!connected ? styles.toolCardPending : ""}`}>
      <div className={styles.toolIcon}>{icon}</div>
      <div className={styles.toolInfo}>
        <div className={styles.toolNameRow}>
          <span className={styles.toolName}>{name}</span>
          <span className={styles.toolCategory}>{category}</span>
        </div>
        <span className={styles.toolDesc}>{description}</span>
      </div>
      {connected ? (
        <span className={styles.connectedBadge}>
          <Check size={12} />
          Connected
        </span>
      ) : (
        <button
          className={styles.connectBtn}
          type="button"
          onClick={() => onConnect?.(id)}
          disabled={connectDisabled}
        >
          Connect
        </button>
      )}
    </div>
  );
}

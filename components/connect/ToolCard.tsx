"use client";

import { Check } from "lucide-react";
import styles from "./ConnectionGate.module.css";

type ToolCardProps = {
  name: string;
  category: string;
  description: string;
  icon: string;
  connected: boolean;
};

export function ToolCard({ name, category, description, icon, connected }: ToolCardProps) {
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
        <button className={styles.connectBtn}>Connect</button>
      )}
    </div>
  );
}

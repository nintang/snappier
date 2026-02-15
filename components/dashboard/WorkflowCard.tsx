"use client";

import Link from "next/link";
import { FileText, Users, MessageSquare, Circle } from "lucide-react";
import styles from "./Dashboard.module.css";

type WorkflowCardProps = {
  id: string;
  name: string;
  description: string;
  icon: "file-text" | "users" | "message-square";
  iconColor: string;
  iconBg: string;
  status: "active" | "draft";
  time: string;
};

const ICONS = {
  "file-text": FileText,
  users: Users,
  "message-square": MessageSquare,
};

export function WorkflowCard({
  id,
  name,
  description,
  icon,
  iconColor,
  iconBg,
  status,
  time,
}: WorkflowCardProps) {
  const Icon = ICONS[icon];

  return (
    <Link href={`/studio/${encodeURIComponent(id)}`} className={styles.workflowCard}>
      <div className={styles.wfThumb} style={{ background: iconBg }}>
        <Icon size={24} color={iconColor} />
      </div>
      <div className={styles.wfInfo}>
        <span className={styles.wfName}>{name}</span>
        <span className={styles.wfDesc}>{description}</span>
      </div>
      <div className={styles.wfMeta}>
        <span
          className={`${styles.wfBadge} ${status === "active" ? styles.wfBadgeActive : styles.wfBadgeDraft}`}
        >
          <Circle
            size={6}
            fill={status === "active" ? "#059669" : "#EA580C"}
            color={status === "active" ? "#059669" : "#EA580C"}
          />
          {status === "active" ? "Active" : "Draft"}
        </span>
        <span className={styles.wfDate}>{time}</span>
      </div>
    </Link>
  );
}

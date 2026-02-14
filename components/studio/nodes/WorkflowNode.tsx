"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  Globe,
  MousePointerClick,
  Keyboard,
  Paperclip,
  FileSearch,
  Table,
} from "lucide-react";
import styles from "./WorkflowNode.module.css";

type WorkflowNodeData = {
  kind: string;
  description: string;
  index: number;
};

const KIND_CONFIG: Record<string, { color: string; bg: string; icon: typeof Globe }> = {
  Navigate: { color: "#57534E", bg: "#F5F5F4", icon: Globe },
  Click: { color: "#16A34A", bg: "#F0FDF4", icon: MousePointerClick },
  Type: { color: "#2563EB", bg: "#EFF6FF", icon: Keyboard },
  Attach: { color: "#EA580C", bg: "#FFF7ED", icon: Paperclip },
  Extract: { color: "#7C3AED", bg: "#F5F3FF", icon: FileSearch },
  Action: { color: "#16A34A", bg: "#F0FDF4", icon: Table },
};

export function WorkflowNode({ data }: NodeProps & { data: WorkflowNodeData }) {
  const config = KIND_CONFIG[data.kind] ?? KIND_CONFIG.Navigate;
  const Icon = config.icon;

  return (
    <div className={styles.node}>
      <Handle type="target" position={Position.Top} className={styles.handle} />
      <div className={styles.iconWrap} style={{ background: config.bg }}>
        <Icon size={16} color={config.color} />
      </div>
      <div className={styles.info}>
        <span className={styles.label} style={{ color: config.color }}>
          {data.kind}
        </span>
        <span className={styles.desc}>{data.description}</span>
      </div>
      <Handle type="source" position={Position.Bottom} className={styles.handle} />
    </div>
  );
}

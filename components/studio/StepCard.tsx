"use client";

import { ToggleRight, Pencil, GripVertical } from "lucide-react";
import type { StepData } from "./WorkflowStudio";
import styles from "./StepCard.module.css";

type StepCardProps = {
  step: StepData;
  index: number;
  isActive: boolean;
  onClick: () => void;
};

const KIND_STYLE: Record<string, string | undefined> = {
  Navigate: styles.kindNavigate,
  Click: styles.kindClick,
  Type: styles.kindType,
  Search: styles.kindSearch,
  Submit: styles.kindSubmit,
  "Switch Tab": styles.kindSwitchTab,
  "Open Link": styles.kindClick,
  "Open Menu": styles.kindClick,
  Action: styles.kindAction,
};

function renderDescription(description: string) {
  // Split on quoted strings and render them as inline data chips
  const parts = description.split(/("[^"]*"|'[^']*')/g);
  if (parts.length === 1) return <span>{description}</span>;

  return (
    <>
      {parts.map((part, i) => {
        if (
          (part.startsWith('"') && part.endsWith('"')) ||
          (part.startsWith("'") && part.endsWith("'"))
        ) {
          const inner = part.slice(1, -1);
          return (
            <span key={i} className={styles.dataChip}>
              {inner}
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

export function StepCard({ step, index, isActive, onClick }: StepCardProps) {
  const kindClass = KIND_STYLE[step.kind] || styles.kindAction;

  return (
    <div
      className={`${styles.card} ${isActive ? styles.cardActive : ""}`}
      onClick={onClick}
    >
      <div className={`${styles.number} ${isActive ? styles.numberActive : ""}`}>
        <span>{index + 1}</span>
      </div>
      <span className={`${styles.kindChip} ${kindClass}`}>{step.kind}</span>
      <div className={styles.info}>
        <div className={styles.desc}>
          {renderDescription(step.description)}
        </div>
      </div>
      <div className={styles.actions}>
        <ToggleRight size={20} className={styles.toggleIcon} />
        <Pencil size={16} className={styles.actionIcon} />
        <GripVertical size={16} className={styles.gripIcon} />
      </div>
    </div>
  );
}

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

export function StepCard({ step, index, isActive, onClick }: StepCardProps) {
  return (
    <div
      className={`${styles.card} ${isActive ? styles.cardActive : ""}`}
      onClick={onClick}
    >
      <div className={`${styles.number} ${isActive ? styles.numberActive : ""}`}>
        <span>{index + 1}</span>
      </div>
      <div className={styles.info}>
        <span className={styles.kind}>{step.kind}</span>
        <span className={styles.desc}>{step.description}</span>
      </div>
      <div className={styles.actions}>
        <ToggleRight size={20} className={styles.toggleIcon} />
        <Pencil size={16} className={styles.actionIcon} />
        <GripVertical size={16} className={styles.gripIcon} />
      </div>
    </div>
  );
}

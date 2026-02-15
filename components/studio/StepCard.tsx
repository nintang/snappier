"use client";

import { useState, useRef, useEffect } from "react";
import { ToggleRight, Pencil, GripVertical, Check, X } from "lucide-react";
import type { StepData } from "./WorkflowStudio";
import styles from "./StepCard.module.css";

type StepCardProps = {
  step: StepData;
  index: number;
  isActive: boolean;
  onClick: () => void;
  onUpdate?: (patch: { description?: string; kind?: string; enabled?: boolean }) => void;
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

export function StepCard({ step, index, isActive, onClick, onUpdate }: StepCardProps) {
  const kindClass = KIND_STYLE[step.kind] || styles.kindAction;
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(step.description);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const commitEdit = () => {
    const trimmed = editValue.trim();
    if (trimmed && trimmed !== step.description) {
      onUpdate?.({ description: trimmed });
    }
    setEditing(false);
  };

  const cancelEdit = () => {
    setEditValue(step.description);
    setEditing(false);
  };

  const disabled = step.enabled === false;

  return (
    <div
      className={`${styles.card} ${isActive ? styles.cardActive : ""} ${disabled ? styles.cardDisabled : ""}`}
      onClick={onClick}
    >
      <div className={`${styles.number} ${isActive ? styles.numberActive : ""}`}>
        <span>{index + 1}</span>
      </div>
      <span className={`${styles.kindChip} ${kindClass}`}>{step.kind}</span>
      <div className={styles.info}>
        <div className={styles.desc}>
          {editing ? (
            <div className={styles.editRow} onClick={(e) => e.stopPropagation()}>
              <input
                ref={inputRef}
                className={styles.editInput}
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitEdit();
                  if (e.key === "Escape") cancelEdit();
                }}
                onBlur={commitEdit}
              />
            </div>
          ) : (
            renderDescription(step.description)
          )}
        </div>
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={`${styles.actionBtn} ${disabled ? styles.toggleOff : ""}`}
          title={disabled ? "Enable step" : "Disable step"}
          onClick={(e) => {
            e.stopPropagation();
            onUpdate?.({ enabled: !disabled });
          }}
        >
          <ToggleRight size={20} className={styles.toggleIcon} />
        </button>
        <button
          type="button"
          className={styles.actionBtn}
          title="Edit description"
          onClick={(e) => {
            e.stopPropagation();
            setEditValue(step.description);
            setEditing(true);
          }}
        >
          <Pencil size={16} className={styles.actionIcon} />
        </button>
        <GripVertical size={16} className={styles.gripIcon} />
      </div>
    </div>
  );
}

"use client";

import { Loader2, Plus } from "lucide-react";
import { StepCard } from "./StepCard";
import type { StepData } from "./WorkflowStudio";
import styles from "./StepsPanel.module.css";

type StepsPanelProps = {
  panelMode: "summary" | "generated";
  onPanelModeChange: (mode: "summary" | "generated") => void;
  steps: StepData[];
  activeStep: string;
  onSelectStep: (id: string) => void;
  onUpdateStep?: (id: string, patch: { description?: string; kind?: string; enabled?: boolean }) => void;
  aiLoading?: boolean;
};

export function StepsPanel({
  panelMode,
  onPanelModeChange,
  steps,
  activeStep,
  onSelectStep,
  onUpdateStep,
  aiLoading,
}: StepsPanelProps) {
  const title = panelMode === "summary" ? "AI Action Summary" : "Generated Workflow";
  const emptyState = "No actions captured yet for this recording.";

  return (
    <div className={panelMode === "generated" ? styles.panelCollapsed : styles.panel}>
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <span className={styles.title}>{title}</span>
          {panelMode === "summary" && aiLoading ? (
            <span className={styles.aiLoadingBadge}>
              <Loader2 size={12} className={styles.spinner} />
              Analyzing...
            </span>
          ) : (
            <span className={styles.stepCount}>{steps.length} steps</span>
          )}
        </div>
        <div className={styles.headerRight}>
          <div className={styles.modeTabs}>
            <button
              className={`${styles.modeTab} ${panelMode === "summary" ? styles.modeTabActive : ""}`}
              onClick={() => onPanelModeChange("summary")}
              type="button"
            >
              Action Summary
            </button>
            <button
              className={`${styles.modeTab} ${panelMode === "generated" ? styles.modeTabActive : ""}`}
              onClick={() => onPanelModeChange("generated")}
              type="button"
            >
              Generated Workflow
            </button>
          </div>
        </div>
      </div>

      {panelMode === "summary" && (
        <div className={styles.stepsList}>
          {aiLoading && (
            <div className={styles.aiLoadingState}>
              <Loader2 size={20} className={styles.spinner} />
              <span>Generating workflow steps...</span>
            </div>
          )}
          {!aiLoading && steps.length === 0 && (
            <div className={styles.emptyState}>{emptyState}</div>
          )}
          {!aiLoading &&
            steps.map((step, i) => (
              <StepCard
                key={step.id}
                step={step}
                index={i}
                isActive={step.id === activeStep}
                onClick={() => onSelectStep(step.id)}
                onUpdate={onUpdateStep ? (patch) => onUpdateStep(step.id, patch) : undefined}
              />
            ))}
          <button className={styles.addStep} type="button" disabled>
            <Plus size={16} />
            <span>Add step</span>
          </button>
        </div>
      )}
    </div>
  );
}

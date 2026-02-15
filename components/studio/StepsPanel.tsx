"use client";

import { Loader2, Plus } from "lucide-react";
import { StepCard } from "./StepCard";
import type { StepData } from "./WorkflowStudio";
import styles from "./StepsPanel.module.css";

type StepsPanelProps = {
  steps: StepData[];
  activeStep: string;
  onSelectStep: (id: string) => void;
  view: "timeline" | "graph";
  onViewChange: (view: "timeline" | "graph") => void;
  onUpdateStep?: (id: string, patch: { description?: string; kind?: string; enabled?: boolean }) => void;
  aiLoading?: boolean;
};

export function StepsPanel({ steps, activeStep, onSelectStep, view, onViewChange, onUpdateStep, aiLoading }: StepsPanelProps) {
  return (
    <div className={view === "graph" ? styles.panelCollapsed : styles.panel}>
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <span className={styles.title}>AI Generated Workflow</span>
          {aiLoading ? (
            <span className={styles.aiLoadingBadge}>
              <Loader2 size={12} className={styles.spinner} />
              Analyzing...
            </span>
          ) : (
            <span className={styles.stepCount}>{steps.length} steps</span>
          )}
        </div>
        <div className={styles.viewTabs}>
          <button
            className={`${styles.viewTab} ${view === "timeline" ? styles.viewTabActive : ""}`}
            onClick={() => onViewChange("timeline")}
          >
            Timeline
          </button>
          <button
            className={`${styles.viewTab} ${view === "graph" ? styles.viewTabActive : ""}`}
            onClick={() => onViewChange("graph")}
          >
            Graph
          </button>
        </div>
      </div>

      {view === "timeline" && (
        <div className={styles.stepsList}>
          {aiLoading && (
            <div className={styles.aiLoadingState}>
              <Loader2 size={20} className={styles.spinner} />
              <span>Generating workflow steps...</span>
            </div>
          )}
          {!aiLoading && steps.length === 0 && (
            <div className={styles.emptyState}>No actions captured yet for this recording.</div>
          )}
          {!aiLoading && steps.map((step, i) => (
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

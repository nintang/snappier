"use client";

import { Plus } from "lucide-react";
import { StepCard } from "./StepCard";
import type { StepData } from "./WorkflowStudio";
import styles from "./StepsPanel.module.css";

type StepsPanelProps = {
  steps: StepData[];
  activeStep: string;
  onSelectStep: (id: string) => void;
  view: "timeline" | "graph";
  onViewChange: (view: "timeline" | "graph") => void;
};

export function StepsPanel({ steps, activeStep, onSelectStep, view, onViewChange }: StepsPanelProps) {
  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <span className={styles.title}>AI Generated Workflow</span>
          <span className={styles.stepCount}>{steps.length} steps</span>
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
          {steps.map((step, i) => (
            <StepCard
              key={step.id}
              step={step}
              index={i}
              isActive={step.id === activeStep}
              onClick={() => onSelectStep(step.id)}
            />
          ))}
          <button className={styles.addStep}>
            <Plus size={16} />
            <span>Add step</span>
          </button>
        </div>
      )}
    </div>
  );
}

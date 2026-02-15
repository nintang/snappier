"use client";

import { useCallback, useRef, useState } from "react";
import type { StepData } from "./WorkflowStudio";
import type { GeneratedWorkflowModel } from "@/lib/workflow-model";
import type { AiWorkflowStep, ProcessAnalysisState } from "@/lib/process-types";
import { ChatPanel } from "./ChatPanel";
import styles from "./VariableDrawer.module.css";

type VariableDrawerProps = {
  activeStep?: StepData;
  workflowTitle: string;
  summarySteps: StepData[];
  generatedWorkflow: GeneratedWorkflowModel | null;
  aiSteps: AiWorkflowStep[] | null;
  analysis: ProcessAnalysisState | null;
  note: string;
  panelMode: "summary" | "generated";
};

const MIN_WIDTH = 240;
const MAX_WIDTH = 600;
const DEFAULT_WIDTH = 300;

export function VariableDrawer({
  workflowTitle,
  summarySteps,
  generatedWorkflow,
  aiSteps,
  analysis,
  note,
  panelMode,
}: VariableDrawerProps) {
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [isDragging, setIsDragging] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setIsDragging(true);

      const startX = e.clientX;
      const startWidth = width;

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const delta = startX - moveEvent.clientX;
        const newWidth = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + delta));
        setWidth(newWidth);
      };

      const handleMouseUp = () => {
        setIsDragging(false);
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
    },
    [width]
  );

  return (
    <div ref={drawerRef} className={styles.drawer} style={{ width }}>
      <div
        className={`${styles.resizeHandle} ${isDragging ? styles.resizeHandleActive : ""}`}
        onMouseDown={handleMouseDown}
      />

      <div className={styles.drawerContent}>
        <ChatPanel
          workflowTitle={workflowTitle}
          summarySteps={summarySteps}
          generatedWorkflow={generatedWorkflow}
          aiSteps={aiSteps}
          analysis={analysis}
          note={note}
          panelMode={panelMode}
        />
      </div>
    </div>
  );
}

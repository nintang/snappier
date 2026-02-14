"use client";

import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { StudioHeader } from "../ui/StudioHeader";
import { RecordingPanel } from "./RecordingPanel";
import { StepsPanel } from "./StepsPanel";
import { VariableDrawer } from "./VariableDrawer";
import dynamic from "next/dynamic";
import styles from "./WorkflowStudio.module.css";

const WorkflowGraph = dynamic(() => import("./WorkflowGraph").then((m) => m.WorkflowGraph), {
  ssr: false,
  loading: () => <div className={styles.graphLoading}>Loading graph...</div>,
});

export type StepData = {
  id: string;
  kind: string;
  description: string;
  enabled: boolean;
};

const MOCK_STEPS: StepData[] = [
  { id: "s1", kind: "Navigate", description: "Go to gmail.com", enabled: true },
  { id: "s2", kind: "Click", description: "Click 'Compose' button", enabled: true },
  { id: "s3", kind: "Type", description: "Type 'Invoice' in subject field", enabled: true },
  { id: "s4", kind: "Click", description: "Attach PDF invoice file", enabled: true },
  { id: "s5", kind: "Extract", description: "Extract PDF data fields", enabled: true },
  { id: "s6", kind: "Action", description: "Add row to Google Sheets", enabled: true },
];

type WorkflowStudioProps = {
  workflowId: string;
};

export function WorkflowStudio({ workflowId: _workflowId }: WorkflowStudioProps) {
  const [title, setTitle] = useState("Invoice Automation");
  const [activeStep, setActiveStep] = useState<string>("s1");
  const [view, setView] = useState<"timeline" | "graph">("timeline");

  return (
    <div className={styles.page}>
      <StudioHeader
        title={title}
        onTitleChange={setTitle}
        connectionStatus="partial"
        connectionCount={{ connected: 2, total: 3 }}
      />

      <div className={styles.banner}>
        <TriangleAlert size={16} />
        <span className={styles.bannerText}>
          1 required tool is not connected. Running and exporting are disabled until all connections
          are set up.
        </span>
        <button className={styles.bannerBtn}>Fix connections</button>
      </div>

      <div className={styles.body}>
        <RecordingPanel />
        <div className={styles.centerPanel}>
          <StepsPanel
            steps={MOCK_STEPS}
            activeStep={activeStep}
            onSelectStep={setActiveStep}
            view={view}
            onViewChange={setView}
          />
          {view === "graph" && (
            <div className={styles.graphContainer}>
              <WorkflowGraph steps={MOCK_STEPS} />
            </div>
          )}
        </div>
        <VariableDrawer activeStep={MOCK_STEPS.find((s) => s.id === activeStep)} />
      </div>
    </div>
  );
}

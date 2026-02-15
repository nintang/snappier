"use client";

import { GitBranch, List, Loader2 } from "lucide-react";

import { isRunningAnalysisStatus, type ProcessAnalysisState } from "@/lib/process-types";
import { StepCard } from "./StepCard";
import type { StepData } from "./WorkflowStudio";
import styles from "./StepsPanel.module.css";

type StepsPanelProps = {
  panelMode: "summary" | "generated";
  onPanelModeChange: (mode: "summary" | "generated") => void;
  steps: StepData[];
  activeStep: string;
  onSelectStep: (id: string) => void;
  analysis?: ProcessAnalysisState | null;
  analysisActionPending?: boolean;
  onStartAnalysis?: () => void;
  onRetryAnalysis?: () => void;
  hasVideo?: boolean;
  generatedStatus?: "not_configured" | "draft" | "ready";
  generatedNodeCount?: number;
  generatedUnresolvedCount?: number;
  onGenerateWorkflow?: () => void;
  generatePending?: boolean;
  generateStageIndex?: number;
  generateElapsedSeconds?: number;
  generatedError?: string | null;
};

const GENERATE_STAGES = [
  "Summarizing captured actions",
  "Matching tools to each step",
  "Building workflow graph",
  "Finalizing draft",
];

function formatElapsedTime(totalSeconds: number) {
  const safeSeconds = Math.max(0, totalSeconds);
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function StepsPanel({
  panelMode,
  onPanelModeChange,
  steps,
  activeStep,
  onSelectStep,
  analysis,
  analysisActionPending = false,
  onStartAnalysis,
  onRetryAnalysis,
  hasVideo = false,
  generatedStatus = "not_configured",
  generatedNodeCount = 0,
  generatedUnresolvedCount = 0,
  onGenerateWorkflow,
  generatePending = false,
  generateStageIndex = 0,
  generateElapsedSeconds = 0,
  generatedError,
}: StepsPanelProps) {
  const emptyState = "No actions captured yet for this recording.";
  const generatedStatusLabel =
    generatedStatus === "ready" ? "Ready" : generatedStatus === "draft" ? "Draft" : "Not configured";
  const hasGeneratedWorkflow =
    generatedStatus === "ready" || generatedStatus === "draft" || generatedNodeCount > 0;
  const canToggleModes = hasGeneratedWorkflow || panelMode === "generated";

  const analysisStatus = analysis?.status ?? (hasVideo ? "idle" : "not_available");
  const analysisProgress = analysis?.progress ?? 0;
  const aiLoading = isRunningAnalysisStatus(analysisStatus);
  const canStartAnalysis = hasVideo && analysisStatus === "idle";
  const canRetryAnalysis = hasVideo && analysisStatus === "failed";
  const canGenerateWorkflow =
    !aiLoading && !generatePending && steps.length > 0 && Boolean(onGenerateWorkflow);
  const activeGenerateStage = Math.max(0, Math.min(GENERATE_STAGES.length - 1, generateStageIndex));

  return (
    <div className={panelMode === "generated" ? styles.panelCollapsed : styles.panel}>
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          {panelMode === "summary" && !aiLoading && steps.length > 0 && (
            <h2 className={styles.panelTitle}>
              Action Summary
            </h2>
          )}
          {panelMode === "generated" && (
            <h2 className={styles.panelTitle}>
              Workflow Steps
            </h2>
          )}
        </div>
        <div className={styles.headerRight}>
          {canToggleModes ? (
            <>
              <div className={styles.modeTabs}>
                <button
                  className={`${styles.modeTab} ${panelMode === "summary" ? styles.modeTabActive : ""}`}
                  onClick={() => onPanelModeChange("summary")}
                  type="button"
                >
                  <List size={14} className={styles.modeTabIcon} />
                  Summary
                </button>
                <button
                  className={`${styles.modeTab} ${panelMode === "generated" ? styles.modeTabActive : ""}`}
                  onClick={() => onPanelModeChange("generated")}
                  type="button"
                >
                  <GitBranch size={14} className={styles.modeTabIcon} />
                  Workflow
                </button>
              </div>
              <button
                className={styles.generateBtn}
                type="button"
                onClick={onGenerateWorkflow}
                disabled={!canGenerateWorkflow}
              >
                {generatePending ? "Regenerating..." : "Regenerate"}
              </button>
            </>
          ) : (
            <button
              className={`${styles.generateBtn} ${styles.generateBtnPrimary}`}
              type="button"
              onClick={onGenerateWorkflow}
              disabled={!canGenerateWorkflow}
            >
              {generatePending ? "Generating..." : "Generate Workflow"}
            </button>
          )}
        </div>
      </div>

      {generatePending && (
        <div className={styles.generateProgressCard} role="status" aria-live="polite" aria-atomic="true">
          <p className={styles.generateProgressTitle}>
            <Loader2 size={14} className={styles.spinner} />
            Generating workflow draft...
          </p>
          <p className={styles.generateProgressSubtitle}>
            {GENERATE_STAGES[activeGenerateStage]} • {formatElapsedTime(generateElapsedSeconds)}
          </p>
          <div className={styles.generateProgressTrack} aria-hidden="true">
            <div className={styles.generateProgressFill} />
          </div>
          <div className={styles.generateProgressStages}>
            {GENERATE_STAGES.map((stage, index) => (
              <span
                key={stage}
                className={`${styles.generateProgressStage} ${
                  index < activeGenerateStage
                    ? styles.generateProgressStageDone
                    : index === activeGenerateStage
                      ? styles.generateProgressStageActive
                      : ""
                }`}
              >
                {stage}
              </span>
            ))}
          </div>
        </div>
      )}

      {panelMode === "summary" && (
        <div className={styles.stepsList}>
          {canStartAnalysis && onStartAnalysis && (
            <div className={styles.promptCard}>
              <div className={styles.promptContent}>
                <p className={styles.promptText}>
                  Your recording is ready. Let&apos;s analyze it to detect the actions you performed.
                </p>
                <button
                  type="button"
                  className={styles.promptBtn}
                  disabled={analysisActionPending}
                  onClick={onStartAnalysis}
                >
                  {analysisActionPending ? "Starting..." : "Analyze recording"}
                </button>
              </div>
            </div>
          )}

          {aiLoading && (
            <div className={styles.analysisProgress}>
              <div className={styles.progressBar}>
                <div
                  className={styles.progressFill}
                  style={{ width: `${Math.max(0, Math.min(100, analysisProgress))}%` }}
                />
              </div>
              <p className={styles.progressLabel}>
                <Loader2 size={14} className={styles.spinner} />
                Analyzing your recording... {analysisProgress}%
              </p>
            </div>
          )}

          {canRetryAnalysis && onRetryAnalysis && (
            <div className={styles.errorCard}>
              <p className={styles.errorText}>
                {analysis?.error || "Something went wrong while analyzing your recording."}
              </p>
              <button
                type="button"
                className={styles.retryBtn}
                disabled={analysisActionPending}
                onClick={onRetryAnalysis}
              >
                {analysisActionPending ? "Retrying..." : "Try again"}
              </button>
            </div>
          )}

          {generatedError && <div className={styles.errorCard}><p className={styles.errorText}>{generatedError}</p></div>}

          {!aiLoading && steps.length === 0 && !canStartAnalysis && !canRetryAnalysis && (
            <div className={styles.emptyState}>{emptyState}</div>
          )}

          {steps.map((step, i) => (
            <StepCard
              key={step.id}
              step={step}
              index={i}
              isActive={step.id === activeStep}
              onClick={() => onSelectStep(step.id)}
            />
          ))}
        </div>
      )}

      {panelMode === "generated" && (
        <div className={styles.generatedPanel}>
          <div className={styles.generatedMeta}>
            <span className={styles.generatedStatus}>Status: {generatedStatusLabel}</span>
            {generatedNodeCount > 0 && (
              <span className={styles.generatedCount}>{generatedNodeCount} steps</span>
            )}
            {generatedUnresolvedCount > 0 && (
              <span className={styles.generatedWarning}>
                {generatedUnresolvedCount} unresolved input
                {generatedUnresolvedCount === 1 ? "" : "s"}
              </span>
            )}
          </div>
          {generatedError && <span className={styles.generatedError}>{generatedError}</span>}
        </div>
      )}
    </div>
  );
}

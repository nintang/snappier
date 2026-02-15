"use client";

import { Loader2 } from "lucide-react";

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
  generatedError?: string | null;
};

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
  generatedError,
}: StepsPanelProps) {
  const title = panelMode === "summary" ? "AI Action Summary" : "Generated Workflow";
  const emptyState = "No actions captured yet for this recording.";
  const generatedStatusLabel =
    generatedStatus === "ready" ? "Ready" : generatedStatus === "draft" ? "Draft" : "Not configured";
  const hasGeneratedWorkflow = generatedStatus === "ready" || generatedStatus === "draft";

  const analysisStatus = analysis?.status ?? (hasVideo ? "idle" : "not_available");
  const analysisProgress = analysis?.progress ?? 0;
  const aiLoading = isRunningAnalysisStatus(analysisStatus);
  const canStartAnalysis = hasVideo && analysisStatus === "idle";
  const canRetryAnalysis = hasVideo && analysisStatus === "failed";
  const canGenerateWorkflow =
    !aiLoading && !generatePending && steps.length > 0 && Boolean(onGenerateWorkflow);

  const actionLabel = generatePending
    ? "Generating..."
    : panelMode === "summary"
      ? hasGeneratedWorkflow
        ? "View Workflow"
        : "Create Workflow"
      : hasGeneratedWorkflow
        ? "Regenerate"
        : "Generate";

  return (
    <div className={panelMode === "generated" ? styles.panelCollapsed : styles.panel}>
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <span className={styles.title}>{title}</span>
          {panelMode === "summary" && !aiLoading && steps.length > 0 && (
            <span className={styles.stepCount}>
              {steps.length} steps
            </span>
          )}
          {panelMode === "generated" && (
            <span className={styles.stepCount}>
              {generatedNodeCount} steps
            </span>
          )}
        </div>
        <div className={styles.headerRight}>
          <div className={styles.modeTabs}>
            <button
              className={`${styles.modeTab} ${panelMode === "summary" ? styles.modeTabActive : ""}`}
              onClick={() => onPanelModeChange("summary")}
              type="button"
            >
              Summary
            </button>
            <button
              className={`${styles.modeTab} ${panelMode === "generated" ? styles.modeTabActive : ""}`}
              onClick={() => onPanelModeChange("generated")}
              type="button"
            >
              Workflow
            </button>
          </div>
          <button
            className={styles.generateBtn}
            type="button"
            onClick={() => {
              if (panelMode === "summary" && hasGeneratedWorkflow) {
                onPanelModeChange("generated");
                return;
              }
              onGenerateWorkflow?.();
            }}
            disabled={panelMode === "summary" && hasGeneratedWorkflow ? false : !canGenerateWorkflow}
          >
            {actionLabel}
          </button>
        </div>
      </div>

      {panelMode === "summary" && (
        <div className={styles.stepsList}>
          {canStartAnalysis && onStartAnalysis && (
            <div className={styles.promptCard}>
              <div className={styles.promptContent}>
                <p className={styles.promptText}>
                  Your recording is ready. Let's analyze it to detect the actions you performed.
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

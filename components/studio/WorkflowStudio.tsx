"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { StudioHeader } from "../ui/StudioHeader";
import { RecordingPanel } from "./RecordingPanel";
import { StepsPanel } from "./StepsPanel";
import { VariableDrawer } from "./VariableDrawer";
import dynamic from "next/dynamic";
import type { ProcessPayload } from "@/lib/process-store";
import type { GeneratedWorkflowModel, WorkflowViewModel } from "@/lib/workflow-model";
import {
  buildRecordingTimestamps,
  buildWorkflowSteps,
  detectToolsFromProcess,
  getConnectionStorageKey,
  inferWorkflowName,
  type WorkflowStep,
} from "@/lib/process-presenter";
import { useWorkflowDraft } from "@/lib/use-workflow-draft";
import styles from "./WorkflowStudio.module.css";

const WorkflowGraph = dynamic(() => import("./WorkflowGraph").then((m) => m.WorkflowGraph), {
  ssr: false,
  loading: () => <div className={styles.graphLoading}>Loading graph...</div>,
});

export type StepData = {
  id: WorkflowStep["id"];
  kind: WorkflowStep["kind"];
  description: WorkflowStep["description"];
  toolId?: string | null;
  enabled: WorkflowStep["enabled"];
  startMs: WorkflowStep["startMs"];
  endMs: WorkflowStep["endMs"];
};

type WorkflowStudioProps = {
  workflowId: string;
};

type LoadState = "loading" | "ready" | "error";
type RunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
type StudioPanelMode = "summary" | "generated";

type RunStartResponse = {
  runId: string;
  processId: string;
  engine: "deterministic" | "semantic";
  status: "queued" | "running";
  sessionId: string | null;
  sessionUrl: string | null;
  startedAt: string;
  message?: string;
  error?: string;
};

type RunDetailResponse = {
  id: string;
  status: RunStatus;
  sessionId: string | null;
  sessionUrl: string | null;
  errorSummary: string | null;
  steps: Array<{
    stepId: string;
    label: string;
    status: "pending" | "running" | "succeeded" | "failed" | "skipped";
    error: string | null;
  }>;
};

function parseConnectionMap(raw: string | null) {
  if (!raw) return {} as Record<string, boolean>;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => [key, Boolean(value)])
    );
  } catch {
    return {} as Record<string, boolean>;
  }
}

export function WorkflowStudio({ workflowId }: WorkflowStudioProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [processData, setProcessData] = useState<ProcessPayload | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [runStatusText, setRunStatusText] = useState("");
  const [runPending, setRunPending] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [activeRunDetail, setActiveRunDetail] = useState<RunDetailResponse | null>(null);
  const [openedSessionUrl, setOpenedSessionUrl] = useState<string | null>(null);
  const [connections, setConnections] = useState<Record<string, boolean>>({});
  const [panelMode, setPanelMode] = useState<StudioPanelMode>("summary");
  const [generatedWorkflow, setGeneratedWorkflow] = useState<GeneratedWorkflowModel | null>(null);
  const [generatedLoading, setGeneratedLoading] = useState(true);
  const [generatedError, setGeneratedError] = useState<string | null>(null);
  const [generatePending, setGeneratePending] = useState(false);
  const [generatedActiveStepId, setGeneratedActiveStepId] = useState("");

  const [aiStepsLoading, setAiStepsLoading] = useState(false);

  useEffect(() => {
    const mode = searchParams.get("mode");
    if (mode === "generated" || mode === "summary") {
      setPanelMode(mode);
    }
  }, [searchParams]);

  useEffect(() => {
    let canceled = false;

    const loadProcess = async () => {
      setLoadState("loading");
      setLoadError(null);
      setGeneratedLoading(true);
      setGeneratedError(null);
      setGeneratedWorkflow(null);

      try {
        const response = await fetch(`/api/process/${encodeURIComponent(workflowId)}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(`Failed to load workflow (${response.status})`);
        }
        const payload = (await response.json()) as ProcessPayload;
        if (canceled) return;

        setProcessData(payload);
        setLoadState("ready");

        // If no AI steps yet, poll until they arrive
        if (!payload.aiSteps || payload.aiSteps.length === 0) {
          setAiStepsLoading(true);
        }

        try {
          const workflowModelResponse = await fetch(
            `/api/process/${encodeURIComponent(workflowId)}/workflow-model`,
            {
              cache: "no-store",
            }
          );
          if (!workflowModelResponse.ok) {
            throw new Error(`Failed to load generated workflow (${workflowModelResponse.status})`);
          }
          const workflowModel = (await workflowModelResponse.json()) as WorkflowViewModel;
          if (canceled) return;
          setGeneratedWorkflow(workflowModel.generatedWorkflow);
        } catch (error) {
          if (canceled) return;
          setGeneratedError(
            error instanceof Error ? error.message : "Unable to load generated workflow."
          );
        } finally {
          if (!canceled) {
            setGeneratedLoading(false);
          }
        }
      } catch (error) {
        if (canceled) return;
        setLoadState("error");
        setLoadError(
          error instanceof Error ? error.message : "Unable to load workflow recording."
        );
        setGeneratedLoading(false);
      }
    };

    void loadProcess();

    return () => {
      canceled = true;
    };
  }, [workflowId]);

  useEffect(() => {
    if (!aiStepsLoading) return;
    let canceled = false;
    let attempts = 0;
    const maxAttempts = 15;

    const poll = setInterval(async () => {
      attempts += 1;
      if (attempts > maxAttempts) {
        setAiStepsLoading(false);
        clearInterval(poll);
        return;
      }
      try {
        const response = await fetch(`/api/process/${encodeURIComponent(workflowId)}`, {
          cache: "no-store",
        });
        if (!response.ok || canceled) return;
        const payload = (await response.json()) as ProcessPayload;
        if (canceled) return;
        if (payload.aiSteps && payload.aiSteps.length > 0) {
          setProcessData(payload);
          setAiStepsLoading(false);
          clearInterval(poll);
        }
      } catch {
        // keep polling
      }
    }, 2000);

    return () => {
      canceled = true;
      clearInterval(poll);
    };
  }, [aiStepsLoading, workflowId]);

  const serverSteps = useMemo<StepData[]>(() => {
    if (!processData) return [];
    return buildWorkflowSteps(processData);
  }, [processData]);

  const serverTitle = useMemo(
    () => processData ? inferWorkflowName(processData, `Workflow ${workflowId.slice(0, 8)}`) : "Recorded workflow",
    [processData, workflowId],
  );

  const draft = useWorkflowDraft(workflowId, serverSteps, serverTitle);
  const { steps: summarySteps, title, activeStepId } = draft;
  const generatedSteps = useMemo<StepData[]>(() => {
    return (generatedWorkflow?.nodes ?? []).map((node, index) => ({
      id: node.id,
      kind: node.title || node.toolId || "Action",
      description: node.description || node.actionId || "Generated tool step",
      toolId: node.toolId,
      enabled: true,
      startMs: index * 1000,
      endMs: index * 1000 + 1000,
    }));
  }, [generatedWorkflow]);
  const generatedEdges = useMemo(() => {
    return (generatedWorkflow?.edges ?? []).map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      label: edge.label,
    }));
  }, [generatedWorkflow]);

  useEffect(() => {
    if (generatedSteps.length === 0) {
      setGeneratedActiveStepId("");
      return;
    }

    if (!generatedSteps.some((step) => step.id === generatedActiveStepId)) {
      setGeneratedActiveStepId(generatedSteps[0].id);
    }
  }, [generatedSteps, generatedActiveStepId]);

  const activeSteps = panelMode === "summary" ? summarySteps : generatedSteps;
  const activeStep = panelMode === "summary" ? activeStepId : generatedActiveStepId;

  const tools = useMemo(() => {
    if (!processData) return [];
    return detectToolsFromProcess(processData);
  }, [processData]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const key = getConnectionStorageKey(workflowId);
    const persisted = parseConnectionMap(window.localStorage.getItem(key));
    const nextConnections: Record<string, boolean> = {};

    for (const tool of tools) {
      nextConnections[tool.id] = Boolean(persisted[tool.id]);
    }

    setConnections(nextConnections);
  }, [workflowId, tools]);

  useEffect(() => {
    if (typeof window === "undefined" || tools.length === 0) return;
    const key = getConnectionStorageKey(workflowId);
    window.localStorage.setItem(key, JSON.stringify(connections));
  }, [workflowId, tools.length, connections]);

  const connectedCount = tools.reduce((count, tool) => {
    return count + (connections[tool.id] ? 1 : 0);
  }, 0);
  const allConnected = tools.length === 0 || connectedCount === tools.length;
  const connectionStatus =
    allConnected ? "connected" : connectedCount === 0 ? "disconnected" : "partial";
  const hasMissingConnections = tools.length > 0 && !allConnected;
  const videoOffsetMs = processData?.trace?.videoOffsetMs ?? 0;
  const recordingTimestamps = buildRecordingTimestamps(
    summarySteps,
    summarySteps.length,
    videoOffsetMs
  );
  const isActiveRunTerminal = Boolean(
    activeRunDetail &&
      (activeRunDetail.status === "succeeded" ||
        activeRunDetail.status === "failed" ||
        activeRunDetail.status === "cancelled")
  );
  const isRunInFlight = Boolean(activeRunId) && !isActiveRunTerminal;

  useEffect(() => {
    if (!activeRunId) return;
    let canceled = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const syncRun = async () => {
      try {
        const response = await fetch(`/api/runs/${encodeURIComponent(activeRunId)}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(`Run status check failed (${response.status})`);
        }

        const run = (await response.json()) as RunDetailResponse;
        if (canceled) return;
        setActiveRunDetail(run);

        if (run.sessionUrl && run.sessionUrl !== openedSessionUrl && typeof window !== "undefined") {
          window.open(run.sessionUrl, "_blank", "noopener,noreferrer");
          setOpenedSessionUrl(run.sessionUrl);
        }

        if (run.status === "queued") {
          setRunStatusText("Deterministic run queued...");
        } else if (run.status === "running") {
          const runningStep = run.steps.find((step) => step.status === "running");
          setRunStatusText(
            runningStep ? `Running: ${runningStep.label}` : "Deterministic run in progress..."
          );
        } else if (run.status === "succeeded") {
          setRunStatusText("Deterministic run completed successfully.");
        } else if (run.status === "failed") {
          const failedStep = run.steps.find((step) => step.status === "failed");
          const reason =
            failedStep?.error || run.errorSummary || "Deterministic replay failed.";
          const where = failedStep?.label ? ` at "${failedStep.label}"` : "";
          setRunStatusText(`Deterministic run failed${where}: ${reason}`);
        } else if (run.status === "cancelled") {
          setRunStatusText(`Run cancelled${run.errorSummary ? `: ${run.errorSummary}` : "."}`);
        }

        if (run.status === "succeeded" || run.status === "failed" || run.status === "cancelled") {
          setActiveRunId(null);
        }
      } catch (error) {
        if (canceled) return;
        setRunStatusText(error instanceof Error ? error.message : "Failed to poll run status.");
      }
    };

    void syncRun();
    timer = setInterval(() => {
      void syncRun();
    }, 2000);

    return () => {
      canceled = true;
      if (timer) clearInterval(timer);
    };
  }, [activeRunId, openedSessionUrl]);

  const handleRunWorkflow = async () => {
    if (runPending || isRunInFlight || hasMissingConnections || summarySteps.length === 0) return;

    setRunPending(true);
    setRunStatusText("Starting deterministic workflow replay...");

    try {
      const response = await fetch("/api/run-workflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ processId: workflowId, engine: "deterministic" }),
      });

      const body = (await response.json().catch(() => null)) as RunStartResponse | null;
      if (!response.ok) {
        throw new Error(body?.error || `Run request failed (${response.status})`);
      }

      setActiveRunId(body?.runId || null);
      setActiveRunDetail(null);
      setOpenedSessionUrl(body?.sessionUrl || null);

      if (body?.sessionUrl && typeof window !== "undefined") {
        window.open(body.sessionUrl, "_blank", "noopener,noreferrer");
      }

      const runLabel = body?.runId ? `Run ${body.runId.slice(0, 8)}... queued.` : "Run queued.";
      setRunStatusText(runLabel);
    } catch (error) {
      setRunStatusText(
        error instanceof Error ? error.message : "Unable to start workflow execution."
      );
    } finally {
      setRunPending(false);
    }
  };

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(processData, null, 2)], {
      type: "application/json",
    });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = `workflow-${workflowId}.json`;
    anchor.click();
    URL.revokeObjectURL(objectUrl);
    setRunStatusText("Workflow export downloaded.");
  };

  const handleGenerateWorkflow = async () => {
    if (generatePending) return;

    setGeneratePending(true);
    setGeneratedError(null);
    setRunStatusText("Generating workflow draft from recorded actions...");

    try {
      const response = await fetch(
        `/api/process/${encodeURIComponent(workflowId)}/workflow-model`,
        {
          method: "POST",
        }
      );
      const body = (await response.json().catch(() => null)) as
        | WorkflowViewModel
        | { error?: string }
        | null;

      if (!response.ok) {
        const errorMessage =
          body && "error" in body && typeof body.error === "string"
            ? body.error
            : `Generation failed (${response.status})`;
        throw new Error(errorMessage);
      }

      const model = body as WorkflowViewModel;
      setGeneratedWorkflow(model.generatedWorkflow);
      setPanelMode("generated");
      setRunStatusText(
        model.generatedWorkflow.status === "ready"
          ? "Generated workflow is ready."
          : model.generatedWorkflow.status === "draft"
            ? "Generated workflow created with unresolved inputs."
            : "No generated workflow could be produced yet."
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to generate workflow.";
      setGeneratedError(message);
      setRunStatusText(message);
    } finally {
      setGeneratePending(false);
    }
  };

  if (loadState === "loading") {
    return (
      <div className={styles.page}>
        <StudioHeader title={title} />
        <div className={styles.loadingState}>Loading workflow data...</div>
      </div>
    );
  }

  if (loadState === "error" || !processData) {
    return (
      <div className={styles.page}>
        <StudioHeader title="Workflow unavailable" />
        <div className={styles.errorState}>
          <p>{loadError || "Workflow not found."}</p>
          <button className={styles.bannerBtn} onClick={() => router.push("/start")}>
            Back to Start
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <StudioHeader
        title={title}
        onTitleChange={draft.setTitle}
        connectionStatus={connectionStatus}
        connectionCount={{ connected: connectedCount, total: tools.length }}
        onRunWorkflow={handleRunWorkflow}
        runDisabled={runPending || isRunInFlight || hasMissingConnections || summarySteps.length === 0}
        runLabel={runPending ? "Starting..." : isRunInFlight ? "Running..." : "Run Workflow"}
        hasDraft={draft.hasDraft}
        onResetDraft={draft.resetDraft}
        onExport={handleExport}
      />

      {hasMissingConnections && (
        <div className={styles.banner}>
          <TriangleAlert size={16} />
          <span className={styles.bannerText}>
            {tools.length - connectedCount} required tool
            {tools.length - connectedCount === 1 ? "" : "s"} not connected. Running is disabled
            until all required connections are set up.
          </span>
          <button
            className={styles.bannerBtn}
            onClick={() => router.push(`/connect/${encodeURIComponent(workflowId)}`)}
          >
            Fix connections
          </button>
        </div>
      )}
      {draft.isDraftStale && (
        <div className={styles.banner}>
          <TriangleAlert size={16} />
          <span className={styles.bannerText}>
            Workflow steps were updated on the server. Your local edits may be out of date.
          </span>
          <button className={styles.bannerBtn} onClick={draft.resetDraft}>
            Reset to latest
          </button>
        </div>
      )}
      {runStatusText && <div className={styles.runStatus}>{runStatusText}</div>}

      <div className={styles.body}>
        <RecordingPanel
          processId={workflowId}
          hasVideo={Boolean(processData.video)}
          timestamps={recordingTimestamps}
        />
        <div className={styles.centerPanel}>
          <StepsPanel
            panelMode={panelMode}
            onPanelModeChange={setPanelMode}
            steps={summarySteps}
            activeStep={activeStep}
            onSelectStep={draft.setActiveStepId}
            onUpdateStep={draft.updateStep}
            aiLoading={aiStepsLoading}
            generatedStatus={generatedWorkflow?.status ?? "not_configured"}
            generatedNodeCount={generatedSteps.length}
            generatedUnresolvedCount={generatedWorkflow?.unresolvedVariables.length ?? 0}
            onGenerateWorkflow={handleGenerateWorkflow}
            generatePending={generatePending}
            generatedError={generatedError}
          />
          {panelMode === "generated" && (
            <div className={styles.graphContainer}>
              {generatedLoading ? (
                <div className={styles.generatedGraphState}>Loading generated workflow...</div>
              ) : generatedSteps.length === 0 ? (
                <div className={styles.generatedGraphState}>
                  No generated workflow yet. Generate it from the{" "}
                  <strong>Action Summary</strong> tab.
                </div>
              ) : (
                <WorkflowGraph
                  steps={generatedSteps}
                  workflowId={`${workflowId}:generated`}
                  graphEdges={generatedEdges}
                />
              )}
            </div>
          )}
        </div>
        <VariableDrawer activeStep={activeSteps.find((step) => step.id === activeStep)} />
      </div>
    </div>
  );
}

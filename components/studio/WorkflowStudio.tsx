"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { TriangleAlert } from "lucide-react";
import { StudioHeader } from "../ui/StudioHeader";
import { RecordingPanel } from "./RecordingPanel";
import { StepsPanel } from "./StepsPanel";
import { VariableDrawer } from "./VariableDrawer";
import dynamic from "next/dynamic";
import {
  isRunningAnalysisStatus,
  type ProcessAnalysisState,
  type ProcessPayload,
} from "@/lib/process-types";
import type { GeneratedWorkflowModel, WorkflowViewModel } from "@/lib/workflow-model";
import {
  buildRecordingTimestamps,
  buildWorkflowSteps,
  getConnectionStorageKey,
  inferWorkflowName,
  type DetectedTool,
  type WorkflowStep,
} from "@/lib/process-presenter";
import { useWorkflowDraft } from "@/lib/use-workflow-draft";
import styles from "./WorkflowStudio.module.css";

const WorkflowGraph = dynamic(() => import("./WorkflowGraph").then((m) => m.WorkflowGraph), {
  ssr: false,
  loading: () => <div className={styles.graphLoading}>Loading graph...</div>,
});

export type StepData = WorkflowStep & {
  toolId?: string | null;
  toolLogo?: string | null;
  nodeType?: string;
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

const GENERATE_STAGE_INTERVAL_MS = 2800;
const GENERATE_STAGE_COUNT = 4;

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
  const { userId } = useAuth();
  const [processData, setProcessData] = useState<ProcessPayload | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const setRunStatusText = (msg: string) => {
    void msg;
  };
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
  const [generateStageIndex, setGenerateStageIndex] = useState(0);
  const [generateElapsedSeconds, setGenerateElapsedSeconds] = useState(0);
  const [generatedActiveStepId, setGeneratedActiveStepId] = useState("");
  const [analysisActionPending, setAnalysisActionPending] = useState(false);
  const [tools, setTools] = useState<DetectedTool[]>([]);

  const loadDetectedTools = useCallback(async () => {
    try {
      const res = await fetch(`/api/process/${encodeURIComponent(workflowId)}/detected-tools`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("fetch failed");
      const data = (await res.json()) as { tools: DetectedTool[] };
      setTools(data.tools);
    } catch {
      // silent — tools just show as empty
      setTools([]);
    }
  }, [workflowId]);

  useEffect(() => {
    if (!generatePending) {
      setGenerateStageIndex(0);
      setGenerateElapsedSeconds(0);
      return;
    }

    const startedAt = Date.now();
    const tick = () => {
      const elapsedMs = Math.max(0, Date.now() - startedAt);
      setGenerateElapsedSeconds(Math.floor(elapsedMs / 1000));
      setGenerateStageIndex(
        Math.min(GENERATE_STAGE_COUNT - 1, Math.floor(elapsedMs / GENERATE_STAGE_INTERVAL_MS))
      );
    };

    tick();
    const timer = setInterval(tick, 300);
    return () => clearInterval(timer);
  }, [generatePending]);

  useEffect(() => {
    const mode = searchParams.get("mode");
    if (mode === "generated" || mode === "summary") {
      setPanelMode(mode);
    }
  }, [searchParams]);

  useEffect(() => {
    const abortController = new AbortController();
    const { signal } = abortController;

    const loadProcess = async () => {
      setLoadState("loading");
      setLoadError(null);
      setGeneratedLoading(true);
      setGeneratedError(null);
      setGeneratedWorkflow(null);
      setTools([]);

      // Fire both fetches in parallel so neither blocks the other
      const processPromise = fetch(`/api/process/${encodeURIComponent(workflowId)}`, {
        cache: "no-store",
        signal,
      });
      const workflowModelPromise = fetch(
        `/api/process/${encodeURIComponent(workflowId)}/workflow-model`,
        { cache: "no-store", signal }
      );

      // Handle process data — show UI as soon as this resolves
      processPromise
        .then(async (response) => {
          if (!response.ok) throw new Error(`Failed to load workflow (${response.status})`);
          const payload = (await response.json()) as ProcessPayload;
          if (signal.aborted) return;
          setProcessData(payload);
          setLoadState("ready");
        })
        .catch((error) => {
          if (signal.aborted) return;
          setLoadState("error");
          setLoadError(
            error instanceof Error ? error.message : "Unable to load workflow recording."
          );
          setGeneratedLoading(false);
          // Process data is required — abort the workflow-model fetch too
          abortController.abort();
        });

      // Handle workflow model — updates independently
      workflowModelPromise
        .then(async (response) => {
          if (!response.ok) throw new Error(`Failed to load generated workflow (${response.status})`);
          const workflowModel = (await response.json()) as WorkflowViewModel;
          if (signal.aborted) return;
          setGeneratedWorkflow(workflowModel.generatedWorkflow);
        })
        .catch((error) => {
          if (signal.aborted) return;
          setGeneratedError(
            error instanceof Error ? error.message : "Unable to load generated workflow."
          );
        })
        .finally(() => {
          if (!signal.aborted) setGeneratedLoading(false);
        });
    };

    void loadProcess();

    return () => {
      abortController.abort();
    };
  }, [workflowId]);

  useEffect(() => {
    const status = processData?.analysis.status;
    if (!status) return;
    if (!isRunningAnalysisStatus(status)) return;
    let canceled = false;

    const poll = setInterval(async () => {
      try {
        const response = await fetch(`/api/process/${encodeURIComponent(workflowId)}`, {
          cache: "no-store",
        });
        if (!response.ok || canceled) return;
        const payload = (await response.json()) as ProcessPayload;
        if (canceled) return;
        setProcessData(payload);
      } catch {
        // keep polling
      }
    }, 2000);

    return () => {
      canceled = true;
      clearInterval(poll);
    };
  }, [processData?.analysis.status, workflowId]);

  // Refetch when we have video + completed analysis but no transcript (background transcription may be running)
  useEffect(() => {
    if (!processData?.video || isRunningAnalysisStatus(processData?.analysis?.status ?? "")) return;
    const hasTranscript = processData.transcript && (processData.transcript.fullText || (processData.transcript.segments?.length ?? 0) > 0);
    if (hasTranscript) return;

    let attempts = 0;
    const maxAttempts = 6;
    const interval = setInterval(async () => {
      attempts++;
      if (attempts > maxAttempts) {
        clearInterval(interval);
        return;
      }
      try {
        const res = await fetch(`/api/process/${encodeURIComponent(workflowId)}`, { cache: "no-store" });
        if (!res.ok) return;
        const payload = (await res.json()) as ProcessPayload;
        const nowHasTranscript = payload.transcript && (payload.transcript.fullText || (payload.transcript.segments?.length ?? 0) > 0);
        if (nowHasTranscript) setProcessData(payload);
      } catch {
        // ignore
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [workflowId, processData?.video, processData?.analysis?.status, processData?.transcript]);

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
      kind:
        node.nodeType === "loop_for_each"
          ? "Loop"
          : node.nodeType === "loop_while"
            ? "While"
            : node.nodeType === "condition"
              ? "Condition"
              : node.title || node.toolId || "Action",
      description:
        node.description ||
        node.actionId ||
        (node.nodeType === "loop_for_each"
          ? "Iterates across a list of items."
          : "Generated workflow step"),
      toolId: node.toolId,
      nodeType: node.nodeType,
      enabled: true,
      startMs: index * 1000,
      endMs: index * 1000 + 1000,
      source: "generated",
    }));
  }, [generatedWorkflow]);
  const generatedEdges = useMemo(() => {
    return (generatedWorkflow?.edges ?? []).map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      label: edge.label,
      kind: edge.kind,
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
  const analysis: ProcessAnalysisState | null = processData?.analysis ?? null;

  useEffect(() => {
    if (panelMode !== "summary") {
      // Only show tool suggestions when the user is viewing the AI task summary.
      setTools([]);
      return;
    }
    void loadDetectedTools();
  }, [panelMode, loadDetectedTools]);

  // Load cached connections instantly, then verify against Composio
  useEffect(() => {
    if (typeof window === "undefined" || tools.length === 0) return;
    if (!userId) return;
    let canceled = false;

    // Show cached values immediately for fast rendering
    const key = getConnectionStorageKey(userId);
    const persisted = parseConnectionMap(window.localStorage.getItem(key));
    const cached: Record<string, boolean> = {};
    for (const tool of tools) {
      cached[tool.id] = Boolean(persisted[tool.id]);
    }
    setConnections(cached);

    // Then verify against Composio API (source of truth)
    Promise.all(
      tools.map(async (tool) => {
        try {
          const res = await fetch(
            `/api/connections/status?toolId=${encodeURIComponent(tool.id)}`
          );
          if (!res.ok) return { toolId: tool.id, connected: false };
          const data = (await res.json()) as { toolId: string; connected: boolean };
          return data;
        } catch {
          return { toolId: tool.id, connected: false };
        }
      })
    ).then((statuses) => {
      if (canceled) return;
      const verified: Record<string, boolean> = {};
      for (const s of statuses) {
        verified[s.toolId] = s.connected;
      }
      setConnections(verified);
      // Persist verified state back to localStorage as cache
      window.localStorage.setItem(key, JSON.stringify(verified));
    });

    return () => { canceled = true; };
  }, [tools, userId]);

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
          setRunStatusText("Workflow execution queued...");
        } else if (run.status === "running") {
          const runningStep = run.steps.find((step) => step.status === "running");
          setRunStatusText(
            runningStep ? `Running: ${runningStep.label}` : "Workflow execution in progress..."
          );
        } else if (run.status === "succeeded") {
          setRunStatusText("Workflow execution completed successfully.");
        } else if (run.status === "failed") {
          const failedStep = run.steps.find((step) => step.status === "failed");
          const reason =
            failedStep?.error || run.errorSummary || "Workflow execution failed.";
          const where = failedStep?.label ? ` at "${failedStep.label}"` : "";
          setRunStatusText(`Workflow execution failed${where}: ${reason}`);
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

  const handleStartAnalysis = async (force = false) => {
    if (analysisActionPending) return;
    setAnalysisActionPending(true);

    try {
      const response = await fetch(`/api/process/${encodeURIComponent(workflowId)}/analysis`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(force ? { force: true } : {}),
      });
      const body = (await response.json().catch(() => null)) as
        | { error?: string; analysis?: ProcessAnalysisState }
        | null;

      if (!response.ok) {
        throw new Error(body?.error || `Failed to start analysis (${response.status})`);
      }

      const processResponse = await fetch(`/api/process/${encodeURIComponent(workflowId)}`, {
        cache: "no-store",
      });
      if (processResponse.ok) {
        const payload = (await processResponse.json()) as ProcessPayload;
        setProcessData(payload);
      } else if (body?.analysis && processData) {
        setProcessData({
          ...processData,
          analysis: body.analysis,
        });
      }
    } catch (error) {
      setRunStatusText(
        error instanceof Error ? error.message : "Unable to start Gemini analysis."
      );
    } finally {
      setAnalysisActionPending(false);
    }
  };

  const handleRunWorkflow = async () => {
    if (runPending || isRunInFlight || hasMissingConnections || summarySteps.length === 0) return;

    if (!generatedWorkflow || generatedWorkflow.status === "not_configured") {
      setRunStatusText("Please generate a workflow first before running.");
      return;
    }

    setRunPending(true);
    setActiveRunDetail(null);
    setOpenedSessionUrl(null);
    setRunStatusText("Starting workflow execution...");

    try {
      const response = await fetch("/api/run-workflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ processId: workflowId }),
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
    setGenerateStageIndex(0);
    setGenerateElapsedSeconds(0);
    setGeneratedError(null);
    setRunStatusText("Generating workflow draft...");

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
      setRunStatusText(`Workflow draft generated with ${model.generatedWorkflow.nodes.length} steps.`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to generate workflow.";
      setGeneratedError(message);
      setRunStatusText("Workflow generation failed.");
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
        runLabel={
          hasMissingConnections
            ? "Connect tools to run"
            : runPending
              ? "Saving..."
              : isRunInFlight
                ? "Saving..."
                : "Save as Workflow"
        }
        hasDraft={draft.hasDraft}
        onResetDraft={draft.resetDraft}
        onExport={handleExport}
      />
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
      {hasMissingConnections && (
        <div className={styles.connectionCta}>
          <span className={styles.connectionCtaText}>
            Required tools are not connected for this workflow.
          </span>
          <button
            type="button"
            className={styles.connectionCtaBtn}
            onClick={() => router.push(`/connect/${encodeURIComponent(workflowId)}`)}
          >
            Connect required tools
          </button>
        </div>
      )}

      <div className={styles.body}>
        <RecordingPanel
          processId={workflowId}
          hasVideo={Boolean(processData.video)}
          timestamps={recordingTimestamps}
          transcript={processData.transcript}
        />
        <div className={styles.centerPanel}>
          <StepsPanel
            panelMode={panelMode}
            onPanelModeChange={setPanelMode}
            steps={summarySteps}
            activeStep={activeStep}
            onSelectStep={draft.setActiveStepId}
            analysis={analysis}
            analysisActionPending={analysisActionPending}
            onStartAnalysis={() => handleStartAnalysis(false)}
            onRetryAnalysis={() => handleStartAnalysis(true)}
            hasVideo={Boolean(processData.video)}
            generatedStatus={generatedWorkflow?.status ?? "not_configured"}
            generatedNodeCount={generatedSteps.length}
            generatedUnresolvedCount={generatedWorkflow?.unresolvedVariables.length ?? 0}
            onGenerateWorkflow={handleGenerateWorkflow}
            generatePending={generatePending}
            generateStageIndex={generateStageIndex}
            generateElapsedSeconds={generateElapsedSeconds}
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
        <VariableDrawer
          activeStep={activeSteps.find((step) => step.id === activeStep)}
          workflowTitle={title}
          summarySteps={summarySteps}
          generatedWorkflow={generatedWorkflow}
          aiSteps={processData.aiSteps}
          analysis={analysis}
          note={processData.note}
          panelMode={panelMode}
        />
      </div>
    </div>
  );
}

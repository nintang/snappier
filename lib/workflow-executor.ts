import { generateText, stepCountIs } from "ai";
import { createGateway } from "@ai-sdk/gateway";
import { getToolsForUser, createToolRouterSession } from "@/lib/composio";
import {
  appendRunLog,
  markRunStarted,
  markRunStepStatus,
  markRunCompleted,
  markRemainingStepsSkipped,
  updateRun,
  type RunStep,
} from "@/lib/run-store";
import type { GeneratedWorkflowModel, GeneratedWorkflowNode } from "@/lib/workflow-model";

type ExecuteWorkflowOptions = {
  runId: string;
  processId: string;
  workflow: GeneratedWorkflowModel;
  /** Composio entity ID — authenticated user ID. */
  entityId: string;
};

type StepResult = {
  nodeId: string;
  success: boolean;
  output: string | null;
  error: string | null;
};

function buildStepPrompt(
  node: GeneratedWorkflowNode,
  previousResults: StepResult[]
): string {
  const parts: string[] = [];

  parts.push(`You are executing step "${node.title}" in a workflow.`);
  parts.push(`Task: ${node.description}`);

  if (node.actionId) {
    parts.push(`Use the Composio action "${node.actionId}" to accomplish this.`);
  }

  if (Object.keys(node.defaults).length > 0) {
    parts.push("Pre-filled parameters (use these values):");
    for (const [key, value] of Object.entries(node.defaults)) {
      parts.push(`  ${key}: ${JSON.stringify(value)}`);
    }
  }

  if (node.unresolvedInputs.length > 0) {
    parts.push(
      `The following required inputs could not be pre-filled: ${node.unresolvedInputs.join(", ")}.`
    );
    parts.push("Try to infer reasonable values or use the tool's defaults.");
  }

  const relevant = previousResults.filter((r) => r.success && r.output).slice(-3);
  if (relevant.length > 0) {
    parts.push("\nContext from previous steps:");
    for (const prev of relevant) {
      parts.push(`  Step ${prev.nodeId}: ${prev.output?.slice(0, 300)}`);
    }
  }

  parts.push("\nExecute this step now. Call the appropriate tool with the correct parameters.");

  return parts.join("\n");
}

function isActionNode(node: GeneratedWorkflowNode) {
  return (node.nodeType === "action" || !node.nodeType) && Boolean(node.actionId);
}

async function executeStep(
  node: GeneratedWorkflowNode,
  tools: Record<string, unknown>,
  previousResults: StepResult[]
): Promise<StepResult> {
  const apiKey = process.env.AI_GATEWAY_API_KEY;
  if (!apiKey) {
    throw new Error("AI_GATEWAY_API_KEY is not configured.");
  }

  const gateway = createGateway({ apiKey });
  const prompt = buildStepPrompt(node, previousResults);

  const result = await generateText({
    model: gateway("anthropic/claude-sonnet-4-5-20250929"),
    tools: tools as Parameters<typeof generateText>[0]["tools"],
    prompt,
    stopWhen: stepCountIs(3),
    maxOutputTokens: 2048,
  });

  const toolOutputs = result.steps
    .flatMap((s) =>
      (s.toolResults ?? []).map((r: Record<string, unknown>) => {
        try {
          const out = r.output;
          return typeof out === "string" ? out : JSON.stringify(out);
        } catch {
          return "Tool returned a result.";
        }
      })
    )
    .join("\n");

  const output = result.text || toolOutputs || "Step completed.";

  return { nodeId: node.id, success: true, output, error: null };
}

export async function executeWorkflow({
  runId,
  processId,
  workflow,
  entityId,
}: ExecuteWorkflowOptions): Promise<void> {
  try {
    const runSteps: RunStep[] = workflow.nodes.map((node) => ({
      stepId: node.id,
      type: isActionNode(node) ? "composio-tool" : "control",
      label: `${node.title}: ${node.description}`.slice(0, 260),
      status: "pending" as const,
      startedAt: null,
      completedAt: null,
      selector: null,
      tabId: null,
      error: null,
    }));

    await updateRun(runId, (run) => ({ ...run, steps: runSteps }));
    await markRunStarted(runId, {});
    await appendRunLog(runId, `Workflow execution started with ${workflow.nodes.length} steps.`);

    const toolkitSlugs = Array.from(
      new Set(
        workflow.nodes
          .filter((node) => isActionNode(node))
          .map((node) => node.toolId)
          .filter((id): id is string => Boolean(id))
      )
    );

    if (toolkitSlugs.length === 0) {
      await appendRunLog(runId, "No Composio tools required for this workflow.");
      await markRunCompleted(runId, "succeeded");
      return;
    }

    // Try tool router session first, fall back to manual per-toolkit loading
    let routerTools: Record<string, unknown> | null = null;
    try {
      const session = await createToolRouterSession(entityId, toolkitSlugs);
      routerTools = (await session.tools()) as Record<string, unknown>;
      await appendRunLog(
        runId,
        `Tool router session created (${session.sessionId}). Loaded tools for: ${toolkitSlugs.join(", ")}`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Tool router failed.";
      await appendRunLog(runId, `Tool router unavailable (${message}), falling back to manual tool loading.`);
    }

    // Fallback: manual per-toolkit loading if tool router failed
    const toolsBySlug = new Map<string, Record<string, unknown>>();
    if (!routerTools) {
      for (const slug of toolkitSlugs) {
        try {
          const tools = (await getToolsForUser(entityId, [slug])) as Record<string, unknown>;
          toolsBySlug.set(slug, tools);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Tool loading failed.";
          await appendRunLog(runId, `Failed to load Composio tools for "${slug}": ${message}`);
        }
      }

      if (toolsBySlug.size === 0) {
        await appendRunLog(runId, "Failed to load any Composio tools.");
        await markRunCompleted(runId, "failed", { errorSummary: "Failed to load Composio tools." });
        return;
      }

      await appendRunLog(runId, `Loaded Composio tools for: ${Array.from(toolsBySlug.keys()).join(", ")}`);
    }

    const previousResults: StepResult[] = [];

    for (const node of workflow.nodes) {
      await markRunStepStatus(runId, node.id, "running");
      await appendRunLog(runId, `Starting step: ${node.title} — ${node.description}`);

      if (!isActionNode(node)) {
        await appendRunLog(
          runId,
          `Skipping control step ${node.id} (${node.nodeType || "control"}): runtime control-flow execution is not enabled yet.`
        );
        await markRunStepStatus(runId, node.id, "skipped");
        previousResults.push({
          nodeId: node.id,
          success: true,
          output: "Skipped control step.",
          error: null,
        });
        continue;
      }

      // Use tool router tools (all tools in one session) or fallback per-toolkit tools
      const stepTools = routerTools
        ? routerTools
        : (node.toolId && toolsBySlug.get(node.toolId)) || {};
      if (!routerTools && node.toolId && Object.keys(stepTools).length === 0) {
        const msg = `No tools loaded for toolkit "${node.toolId}". Skipping step.`;
        await appendRunLog(runId, msg);
        await markRunStepStatus(runId, node.id, "failed", { error: msg });
        await markRemainingStepsSkipped(runId, node.id);
        await markRunCompleted(runId, "failed", {
          errorSummary: `Failed at "${node.title}": ${msg}`,
        });
        return;
      }

      try {
        const result = await executeStep(node, stepTools, previousResults);
        await markRunStepStatus(runId, node.id, "succeeded");
        await appendRunLog(
          runId,
          `Step ${node.id} succeeded: ${result.output?.slice(0, 200) ?? "OK"}`
        );
        previousResults.push(result);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Step execution failed.";
        await markRunStepStatus(runId, node.id, "failed", { error: errorMessage });
        await appendRunLog(runId, `Step ${node.id} failed: ${errorMessage}`);
        await markRemainingStepsSkipped(runId, node.id);
        await markRunCompleted(runId, "failed", {
          errorSummary: `Failed at "${node.title}": ${errorMessage}`,
        });
        return;
      }
    }

    await markRunCompleted(runId, "succeeded");
    await appendRunLog(runId, "Workflow execution completed successfully.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected execution error.";
    console.error(`[workflow-executor] fatal error for run ${runId}:`, error);
    await markRunCompleted(runId, "failed", { errorSummary: message }).catch(() => {});
  }
}

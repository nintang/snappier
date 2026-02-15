"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import { Send, Trash2 } from "lucide-react";
import ReactMarkdown from "react-markdown";
import type { StepData } from "./WorkflowStudio";
import type { GeneratedWorkflowModel } from "@/lib/workflow-model";
import type { AiWorkflowStep, ProcessAnalysisState } from "@/lib/process-types";
import styles from "./ChatPanel.module.css";

type ChatPanelProps = {
  workflowTitle: string;
  summarySteps: StepData[];
  generatedWorkflow: GeneratedWorkflowModel | null;
  aiSteps: AiWorkflowStep[] | null;
  analysis: ProcessAnalysisState | null;
  note: string;
  panelMode: "summary" | "generated";
};

function buildWorkflowContext(props: ChatPanelProps): string {
  const { workflowTitle, summarySteps, generatedWorkflow, aiSteps, analysis, note, panelMode } = props;
  const parts: string[] = [];

  // Title & note
  parts.push(`# Workflow: ${workflowTitle}`);
  parts.push(`Current view: ${panelMode === "generated" ? "Generated Workflow (graph view with nodes, edges, and tool configurations)" : "Summary (recorded action steps from the original recording)"}`);
  if (note) {
    parts.push(`User note: ${note}`);
  }

  // Analysis status
  if (analysis) {
    parts.push(`\nAnalysis status: ${analysis.status}${analysis.message ? ` — ${analysis.message}` : ""}`);
    if (analysis.error) {
      parts.push(`Analysis error: ${analysis.error}`);
    }
  }

  // AI-analyzed steps (richer than summary steps — includes intent, evidence, page URLs)
  if (aiSteps && aiSteps.length > 0) {
    parts.push("\n## AI-Analyzed Recording Steps");
    for (let i = 0; i < aiSteps.length; i++) {
      const step = aiSteps[i];
      let line = `${i + 1}. [${step.kind}] ${step.title || step.description}`;
      if (step.description && step.title && step.description !== step.title) {
        line += ` — ${step.description}`;
      }
      if (step.intent) line += ` | Intent: ${step.intent}`;
      if (step.uiAction) line += ` | UI action: ${step.uiAction}`;
      if (step.target) line += ` | Target: ${step.target}`;
      if (step.pageUrl) line += ` | Page: ${step.pageUrl}`;
      if (step.evidence) line += ` | Evidence: ${step.evidence}`;
      parts.push(line);
    }
  }

  // Summary steps (fallback if no AI steps, or complementary)
  if (summarySteps.length > 0 && (!aiSteps || aiSteps.length === 0)) {
    parts.push("\n## Recorded Flow (Summary Steps)");
    for (const step of summarySteps) {
      let line = `- Step ${step.id}: [${step.kind}] ${step.description}`;
      if (step.pageUrl) line += ` | Page: ${step.pageUrl}`;
      if (step.intent) line += ` | Intent: ${step.intent}`;
      parts.push(line);
    }
  }

  // Generated workflow
  if (generatedWorkflow && generatedWorkflow.nodes.length > 0) {
    parts.push("\n## Generated Workflow");
    parts.push(`Status: ${generatedWorkflow.status}`);
    if (generatedWorkflow.metadata?.reason) {
      parts.push(`Reason: ${generatedWorkflow.metadata.reason}`);
    }

    parts.push("\n### Nodes");
    for (const node of generatedWorkflow.nodes) {
      const tool = node.toolId ? ` (tool: ${node.toolId})` : "";
      let line = `- ${node.id}: [${node.nodeType}] ${node.title}${tool} — ${node.description}`;
      if (node.requiredInputs.length > 0) {
        line += ` | Inputs: ${node.requiredInputs.join(", ")}`;
      }
      if (node.unresolvedInputs.length > 0) {
        line += ` | UNRESOLVED: ${node.unresolvedInputs.join(", ")}`;
      }
      parts.push(line);
    }

    if (generatedWorkflow.edges.length > 0) {
      parts.push("\n### Edges");
      for (const edge of generatedWorkflow.edges) {
        const label = edge.label ? ` [${edge.label}]` : "";
        parts.push(`- ${edge.source} → ${edge.target}${label} (${edge.kind ?? "sequence"})`);
      }
    }

    if (generatedWorkflow.variables.length > 0) {
      parts.push("\n### Variables");
      for (const v of generatedWorkflow.variables) {
        const req = v.required ? " (required)" : "";
        parts.push(`- ${v.key}: ${v.valueType}${req} [source: ${v.source}]`);
      }
    }

    if (generatedWorkflow.unresolvedVariables.length > 0) {
      parts.push(`\n### Unresolved Variables: ${generatedWorkflow.unresolvedVariables.join(", ")}`);
    }
  }

  return parts.join("\n");
}

const EXAMPLE_PROMPTS = [
  "Summarize this workflow",
  "What tools are used?",
  "Any unresolved inputs?",
  "How can I improve this?",
  "Explain the loop logic",
];

export function ChatPanel(props: ChatPanelProps) {
  const {
    workflowTitle,
    summarySteps,
    generatedWorkflow,
    aiSteps,
    analysis,
    note,
    panelMode,
  } = props;

  const workflowContext = useMemo(
    () =>
      buildWorkflowContext({
        workflowTitle,
        summarySteps,
        generatedWorkflow,
        aiSteps,
        analysis,
        note,
        panelMode,
      }),
    [workflowTitle, summarySteps, generatedWorkflow, aiSteps, analysis, note, panelMode]
  );

  const { messages, sendMessage, setMessages, status, stop, error } = useChat({
    transport: new DefaultChatTransport({
      api: "/api/chat",
      body: { workflowContext },
    }),
  });
  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  const isLoading = status === "submitted" || status === "streaming";

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, status]);

  const handlePromptPill = (text: string) => {
    if (isLoading) return;
    sendMessage({ text });
  };

  return (
    <div className={styles.panel}>
      <div className={styles.messages}>
        {messages.length === 0 && (
          <div className={styles.emptyWrap}>
            <div className={styles.empty}>
              Ask anything about your workflow...
            </div>
            <div className={styles.pills}>
              {EXAMPLE_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className={styles.pill}
                  onClick={() => handlePromptPill(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((message) => (
          <div
            key={message.id}
            className={
              message.role === "user" ? styles.userMsg : styles.assistantMsg
            }
          >
            <span className={styles.role}>
              {message.role === "user" ? "You" : "AI"}
            </span>
            <div className={styles.content}>
              {message.parts.map((part, i) =>
                part.type === "text" ? (
                  message.role === "user" ? (
                    <span key={i}>{part.text}</span>
                  ) : (
                    <ReactMarkdown key={i}>{part.text}</ReactMarkdown>
                  )
                ) : null
              )}
            </div>
          </div>
        ))}
        {status === "submitted" && (
          <div className={styles.assistantMsg}>
            <span className={styles.role}>AI</span>
            <div className={styles.content}>
              <span className={styles.thinking}>Thinking...</span>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {error && <div className={styles.error}>Error: {error.message}</div>}

      {messages.length > 0 && (
        <button
          type="button"
          className={styles.clearBtn}
          onClick={() => setMessages([])}
        >
          <Trash2 size={12} />
          Clear chat
        </button>
      )}

      <form
        className={styles.inputRow}
        onSubmit={(e) => {
          e.preventDefault();
          if (!input.trim() || isLoading) return;
          sendMessage({ text: input });
          setInput("");
        }}
      >
        <input
          className={styles.input}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={isLoading}
          placeholder="Ask about your workflow..."
        />
        {isLoading ? (
          <button
            type="button"
            className={styles.sendBtn}
            onClick={() => stop()}
          >
            Stop
          </button>
        ) : (
          <button
            type="submit"
            className={styles.sendBtn}
            disabled={!input.trim()}
          >
            <Send size={14} />
          </button>
        )}
      </form>
    </div>
  );
}

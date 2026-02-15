"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StepData } from "@/components/studio/WorkflowStudio";

export type StepOverride = {
  description?: string;
  kind?: string;
  enabled?: boolean;
};

type WorkflowDraft = {
  version: 1;
  title: string | null;
  view: "timeline" | "graph" | null;
  activeStepId: string | null;
  stepOrder: string[] | null;
  stepOverrides: Record<string, StepOverride>;
  updatedAt: string;
};

function getDraftKey(workflowId: string) {
  return `snappier.draft.${workflowId}`;
}

function loadDraft(workflowId: string): WorkflowDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(getDraftKey(workflowId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.version !== 1) return null;
    return parsed as WorkflowDraft;
  } catch {
    return null;
  }
}

function persistDraft(workflowId: string, draft: WorkflowDraft) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(getDraftKey(workflowId), JSON.stringify(draft));
}

function clearDraft(workflowId: string) {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(getDraftKey(workflowId));
}

function mergeSteps(serverSteps: StepData[], draft: WorkflowDraft | null): StepData[] {
  if (!draft) return serverSteps;

  let merged = serverSteps.map((step) => {
    const override = draft.stepOverrides[step.id];
    if (!override) return step;
    return {
      ...step,
      description: override.description ?? step.description,
      kind: override.kind ?? step.kind,
      enabled: override.enabled ?? step.enabled,
    };
  });

  if (draft.stepOrder) {
    const byId = new Map(merged.map((s) => [s.id, s]));
    const ordered: StepData[] = [];
    for (const id of draft.stepOrder) {
      const step = byId.get(id);
      if (step) {
        ordered.push(step);
        byId.delete(id);
      }
    }
    for (const step of byId.values()) {
      ordered.push(step);
    }
    merged = ordered;
  }

  return merged;
}

function emptyDraft(): WorkflowDraft {
  return {
    version: 1,
    title: null,
    view: null,
    activeStepId: null,
    stepOrder: null,
    stepOverrides: {},
    updatedAt: new Date().toISOString(),
  };
}

function isDraftEmpty(draft: WorkflowDraft): boolean {
  return (
    draft.title === null &&
    draft.view === null &&
    draft.activeStepId === null &&
    draft.stepOrder === null &&
    Object.keys(draft.stepOverrides).length === 0
  );
}

export function useWorkflowDraft(
  workflowId: string,
  serverSteps: StepData[],
  serverTitle: string,
) {
  const [draft, setDraft] = useState<WorkflowDraft>(() => loadDraft(workflowId) ?? emptyDraft());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reload draft when workflowId changes
  useEffect(() => {
    setDraft(loadDraft(workflowId) ?? emptyDraft());
  }, [workflowId]);

  // Debounced save
  const scheduleSave = useCallback(
    (next: WorkflowDraft) => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        if (isDraftEmpty(next)) {
          clearDraft(workflowId);
        } else {
          persistDraft(workflowId, next);
        }
      }, 500);
    },
    [workflowId],
  );

  const update = useCallback(
    (fn: (prev: WorkflowDraft) => WorkflowDraft) => {
      setDraft((prev) => {
        const next = { ...fn(prev), updatedAt: new Date().toISOString() };
        scheduleSave(next);
        return next;
      });
    },
    [scheduleSave],
  );

  // Merged state
  const steps = useMemo(() => mergeSteps(serverSteps, draft), [serverSteps, draft]);

  const title = draft.title ?? serverTitle;
  const view = draft.view ?? "timeline";
  const activeStepId = useMemo(() => {
    if (draft.activeStepId && steps.some((s) => s.id === draft.activeStepId)) {
      return draft.activeStepId;
    }
    return steps[0]?.id ?? "";
  }, [draft.activeStepId, steps]);

  // Staleness
  const isDraftStale = useMemo(() => {
    if (!draft.stepOrder) return false;
    const serverIds = serverSteps.map((s) => s.id).join(",");
    return draft.stepOrder.join(",") !== serverIds;
  }, [draft.stepOrder, serverSteps]);

  const hasDraft = !isDraftEmpty(draft);

  // Setters
  const setTitle = useCallback(
    (t: string) => update((d) => ({ ...d, title: t === serverTitle ? null : t })),
    [update, serverTitle],
  );

  const setView = useCallback(
    (v: "timeline" | "graph") => update((d) => ({ ...d, view: v === "timeline" ? null : v })),
    [update],
  );

  const setActiveStepId = useCallback(
    (id: string) => update((d) => ({ ...d, activeStepId: id })),
    [update],
  );

  const updateStep = useCallback(
    (id: string, patch: StepOverride) => {
      update((d) => ({
        ...d,
        stepOverrides: {
          ...d.stepOverrides,
          [id]: { ...d.stepOverrides[id], ...patch },
        },
      }));
    },
    [update],
  );

  const reorderSteps = useCallback(
    (orderedIds: string[]) => {
      update((d) => ({ ...d, stepOrder: orderedIds }));
    },
    [update],
  );

  const resetDraft = useCallback(() => {
    clearDraft(workflowId);
    setDraft(emptyDraft());
  }, [workflowId]);

  return {
    steps,
    title,
    view,
    activeStepId,
    setTitle,
    setView,
    setActiveStepId,
    updateStep,
    reorderSteps,
    hasDraft,
    resetDraft,
    isDraftStale,
  };
}

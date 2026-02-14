export type ProcessPayload = {
  sourceTabId: number | null;
  startedAt: string;
  completedAt: string;
  note: string;
};

const processStore = new Map<string, ProcessPayload>();

export function saveProcessResult(id: string, payload: ProcessPayload) {
  processStore.set(id, payload);
}

export function getProcessResult(id: string) {
  return processStore.get(id) ?? null;
}

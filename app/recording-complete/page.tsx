import type { Metadata } from "next";
import { getProcessResult } from "@/lib/process-store";
import { RecordingComplete } from "@/components/recording-complete/RecordingComplete";
import { formatDuration, getActionCount } from "@/lib/process-presenter";
import { detectToolsForProcess } from "@/lib/tools";

export const metadata: Metadata = {
  title: "Recording Complete — Workflow Studio",
};

type Props = {
  searchParams: Promise<{ processId?: string }>;
};

export default async function RecordingCompletePage({ searchParams }: Props) {
  const { processId } = await searchParams;
  const emptyStateStyle = {
    minHeight: "100dvh",
    padding: 24,
    display: "grid",
    placeItems: "center",
    textAlign: "center" as const,
  };

  if (!processId) {
    return (
      <main style={emptyStateStyle}>
        <p>No process ID provided.</p>
      </main>
    );
  }

  const payload = await getProcessResult(processId);

  if (!payload) {
    return (
      <main style={emptyStateStyle}>
        <p>Process not found.</p>
      </main>
    );
  }

  const duration = formatDuration(payload.startedAt, payload.completedAt);
  const actionCount = getActionCount(payload);
  const toolCount = (await detectToolsForProcess(payload)).length;

  return (
    <RecordingComplete
      processId={processId}
      duration={duration}
      actionCount={actionCount}
      toolCount={toolCount}
      hasVideo={!!payload.video}
    />
  );
}

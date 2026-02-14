import type { Metadata } from "next";
import { getProcessResult } from "@/lib/process-store";
import { RecordingComplete } from "@/components/recording-complete/RecordingComplete";

export const metadata: Metadata = {
  title: "Recording Complete — Workflow Studio",
};

type Props = {
  searchParams: Promise<{ processId?: string }>;
};

function formatDuration(startedAt: string, completedAt: string): string {
  const start = new Date(startedAt).getTime();
  const end = new Date(completedAt).getTime();
  const totalSeconds = Math.round((end - start) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes} min ${seconds} sec`;
}

export default async function RecordingCompletePage({ searchParams }: Props) {
  const { processId } = await searchParams;

  if (!processId) {
    return (
      <main style={{ padding: 48, textAlign: "center" }}>
        <p>No process ID provided.</p>
      </main>
    );
  }

  const payload = await getProcessResult(processId);

  if (!payload) {
    return (
      <main style={{ padding: 48, textAlign: "center" }}>
        <p>Process not found.</p>
      </main>
    );
  }

  const duration = formatDuration(payload.startedAt, payload.completedAt);
  const actionCount = payload.trace?.semanticActions?.length ?? payload.activities.length;
  const toolCount = 3; // Mock — would be derived from analyzing URLs/domains in semantic actions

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

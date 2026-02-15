import type { Metadata } from "next";
import { auth } from "@clerk/nextjs/server";
import { getProcessResult } from "@/lib/process-store";
import { RecordingComplete } from "@/components/recording-complete/RecordingComplete";

export const metadata: Metadata = {
  title: "Recording Complete — Workflow Studio",
};

type Props = {
  searchParams: Promise<{ processId?: string }>;
};

export default async function RecordingCompletePage({ searchParams }: Props) {
  const { userId } = await auth();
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

  if (!userId) {
    return (
      <main style={emptyStateStyle}>
        <p>Please sign in.</p>
      </main>
    );
  }

  const payload = await getProcessResult(processId, userId);

  if (!payload) {
    return (
      <main style={emptyStateStyle}>
        <p>Process not found.</p>
      </main>
    );
  }

  return (
    <RecordingComplete
      processId={processId}
      hasVideo={!!payload.video}
    />
  );
}

import { getProcessResult } from "@/lib/process-store";

type Props = {
  searchParams: Promise<{ processId?: string }>;
};

export default async function ProcessCompletedPage({ searchParams }: Props) {
  const { processId } = await searchParams;
  const payload = processId ? await getProcessResult(processId) : null;

  return (
    <main>
      <h1>Process completed</h1>
      {!processId && <p>No process id was provided.</p>}
      {processId && !payload && (
        <p>
          Process id <code>{processId}</code> was not found.
        </p>
      )}
      {processId && payload && (
        <>
          <p>
            Received process data for <code>{processId}</code>.
          </p>
          <ul>
            <li>Source tab ID: {payload.sourceTabId ?? "unknown"}</li>
            <li>Started at: {payload.startedAt}</li>
            <li>Completed at: {payload.completedAt}</li>
            <li>Note: {payload.note}</li>
          </ul>
          {payload.video ? (
            <video
              controls
              style={{ width: "100%", marginTop: "1rem", borderRadius: "8px" }}
              src={`data:${payload.video.mimeType};base64,${payload.video.base64}`}
            />
          ) : (
            <p>No video was uploaded for this process.</p>
          )}
        </>
      )}
    </main>
  );
}

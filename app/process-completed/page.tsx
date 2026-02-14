import { getProcessResult } from "@/lib/process-store";

type Props = {
  searchParams: Promise<{ processId?: string }>;
};

export default async function ProcessCompletedPage({ searchParams }: Props) {
  const { processId } = await searchParams;
  const payload = processId ? await getProcessResult(processId) : null;
  const activities = payload?.activities ?? [];
  const activitiesByType = Object.entries(
    activities.reduce<Record<string, number>>((acc, activity) => {
      acc[activity.type] = (acc[activity.type] || 0) + 1;
      return acc;
    }, {})
  );
  const activitiesByArea = Object.entries(
    activities.reduce<Record<string, number>>((acc, activity) => {
      acc[activity.area] = (acc[activity.area] || 0) + 1;
      return acc;
    }, {})
  );

  return (
    <main className="process-page">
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
            <li>Captured activities: {activities.length}</li>
          </ul>

          <div className="process-grid">
            <section>
              <h2>Recording</h2>
              {payload.video ? (
                <video
                  controls
                  className="process-video"
                  src={`/api/process/${encodeURIComponent(processId)}/video`}
                />
              ) : (
                <p>No video was uploaded for this process.</p>
              )}
            </section>

            <aside className="events-panel">
              <h2>Activity events</h2>
              {activities.length === 0 && <p>No browser events were captured.</p>}
              {activities.length > 0 && (
                <>
                  <p>
                    By event type:{" "}
                    {activitiesByType.map(([type, count]) => `${type} (${count})`).join(", ")}
                  </p>
                  <p>
                    By page area:{" "}
                    {activitiesByArea.map(([area, count]) => `${area} (${count})`).join(", ")}
                  </p>
                  <ol className="events-list">
                    {activities.map((activity, index) => (
                      <li key={`${activity.timestamp}-${index}`}>
                        <strong>{activity.action}</strong>{" "}
                        {activity.label ? `on "${activity.label}" ` : ""}
                        in <code>{activity.area}</code>
                        {typeof activity.elapsedMs === "number" && (
                          <> at {(activity.elapsedMs / 1000).toFixed(2)}s</>
                        )}
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </aside>
          </div>
        </>
      )}
    </main>
  );
}

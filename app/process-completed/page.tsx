import {
  getProcessResult,
  type SemanticAction,
  type TraceEvent,
} from "@/lib/process-store";
import { computeTraceQuality } from "@/lib/trace-quality";

type Props = {
  searchParams: Promise<{ processId?: string; view?: string }>;
};

function summarizeByKey(items: string[]) {
  return Object.entries(
    items.reduce<Record<string, number>>((acc, item) => {
      acc[item] = (acc[item] || 0) + 1;
      return acc;
    }, {})
  );
}

function formatRawEvent(event: TraceEvent) {
  if (event.type === "ui.keydown") {
    const code = typeof event.details.code === "string" ? event.details.code : "unknown";
    const ctrl = Boolean(event.details.ctrlKey);
    return `keyboard input (code=${code}, ctrl=${ctrl}) in ${event.area}`;
  }

  if (event.type === "page.navigation") {
    const fromUrl = typeof event.details.fromUrl === "string" ? event.details.fromUrl : "";
    const toUrl = typeof event.details.toUrl === "string" ? event.details.toUrl : event.url || "unknown";
    return `page transition: ${fromUrl || "(entry)"} -> ${toUrl}`;
  }

  if (event.type === "page.dom_summary") {
    const interactiveCount =
      typeof event.details.interactiveCount === "number" ? event.details.interactiveCount : 0;
    return `dom summary in ${event.area}: interactive=${interactiveCount}`;
  }

  if (event.type === "ui.click") {
    return `click in ${event.area}${event.label ? ` on "${event.label}"` : ""}`;
  }

  if (event.type === "ui.submit") {
    return `form submit in ${event.area}${event.label ? ` for "${event.label}"` : ""}`;
  }

  if (event.type === "tab.activated") {
    return `tab activated (tabId=${event.tabId})`;
  }

  if (event.type === "tab.updated") {
    return `tab updated (tabId=${event.tabId})`;
  }

  return `${event.type} in ${event.area}`;
}

function formatSemanticAction(action: SemanticAction) {
  return `${action.description} (confidence ${(action.confidence * 100).toFixed(0)}%)`;
}

export default async function ProcessCompletedPage({ searchParams }: Props) {
  const { processId, view } = await searchParams;
  const payload = processId ? await getProcessResult(processId) : null;

  const trace = payload?.trace;
  const rawEvents = trace?.rawEvents ?? [];
  const semanticActions = trace?.semanticActions ?? [];
  const quality = computeTraceQuality(rawEvents, semanticActions);

  const activities = payload?.activities ?? [];

  const stats =
    trace?.stats ?? {
      tabCount: 0,
      eventCount: activities.length,
      navigationCount: 0,
      keyboardCount: activities.filter((activity) => activity.type.includes("key")).length,
      domSummaryCount: 0,
    };

  const eventsByType = summarizeByKey(rawEvents.map((event) => event.type));
  const eventsByArea = summarizeByKey(rawEvents.map((event) => event.area));

  const panelView = view === "raw" ? "raw" : "semantic";
  const encodedProcessId = processId ? encodeURIComponent(processId) : "";
  const semanticHref = `/process-completed?processId=${encodedProcessId}&view=semantic`;
  const rawHref = `/process-completed?processId=${encodedProcessId}&view=raw`;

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
            <li>Trace version: {trace?.version ?? "legacy"}</li>
            <li>Total trace events: {stats.eventCount}</li>
            <li>Semantic actions: {semanticActions.length}</li>
            <li>Tabs observed: {stats.tabCount}</li>
            <li>Navigation events: {stats.navigationCount}</li>
            <li>Keyboard events: {stats.keyboardCount}</li>
            <li>Unknown area ratio: {(quality.unknownAreaRatio * 100).toFixed(1)}%</li>
            <li>DOM summary ratio: {(quality.domSummaryRatio * 100).toFixed(1)}%</li>
            <li>
              Low-confidence semantic actions: {(quality.lowConfidenceActionRatio * 100).toFixed(1)}%
            </li>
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
              <h2>Trace events</h2>
              <div className="events-tabs" role="tablist" aria-label="Trace views">
                <a
                  role="tab"
                  aria-selected={panelView === "semantic"}
                  className={`events-tab ${panelView === "semantic" ? "is-active" : ""}`}
                  href={semanticHref}
                >
                  Semantic actions
                </a>
                <a
                  role="tab"
                  aria-selected={panelView === "raw"}
                  className={`events-tab ${panelView === "raw" ? "is-active" : ""}`}
                  href={rawHref}
                >
                  Raw events
                </a>
              </div>

              {eventsByType.length > 0 && (
                <p>
                  By type: {eventsByType.map(([type, count]) => `${type} (${count})`).join(", ")}
                </p>
              )}

              {eventsByArea.length > 0 && (
                <p>
                  By area: {eventsByArea.map(([area, count]) => `${area} (${count})`).join(", ")}
                </p>
              )}

              {quality.topUnknownPatterns.length > 0 && (
                <p>
                  Top unknown patterns: {quality.topUnknownPatterns.join(", ")}
                </p>
              )}

              {panelView === "semantic" && (
                <>
                  {semanticActions.length === 0 && <p>No semantic actions available.</p>}
                  {semanticActions.length > 0 && (
                    <ol className="events-list">
                      {semanticActions.map((action) => (
                        <li key={action.actionId} className="semantic-row">
                          <strong>{action.kind}</strong> - {formatSemanticAction(action)}
                          <div className="event-meta">
                            {action.startMs}ms to {action.endMs}ms, tab {action.tabId}
                          </div>
                          {action.confidenceReason && (
                            <div className="event-meta event-reason">{action.confidenceReason}</div>
                          )}
                        </li>
                      ))}
                    </ol>
                  )}
                </>
              )}

              {panelView === "raw" && (
                <>
                  {rawEvents.length === 0 && <p>No raw trace events captured.</p>}
                  {rawEvents.length > 0 && (
                    <ol className="events-list">
                      {rawEvents.slice(-400).map((event) => (
                        <li
                          key={event.eventId}
                          className={`raw-row ${event.type === "page.navigation" ? "raw-row-nav" : ""}`}
                        >
                          <strong>{event.type}</strong> - {formatRawEvent(event)}
                          <div className="event-meta">
                            {event.elapsedMs}ms, tab {event.tabId}, area {event.area}
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </>
              )}
            </aside>
          </div>
        </>
      )}
    </main>
  );
}

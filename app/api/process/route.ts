import {
  activitiesFromRawEvents,
  buildTraceFromLegacyActivities,
  normalizeActivities,
  normalizeTraceV2,
  saveProcessResult,
  type ProcessPayload,
} from "@/lib/process-store";
import { randomUUID } from "crypto";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const body = (await request.json()) as Partial<ProcessPayload>;

  if (!body.note || !body.startedAt || !body.completedAt) {
    return NextResponse.json(
      { error: "Missing required fields" },
      { status: 400 }
    );
  }

  const sourceTabId =
    typeof body.sourceTabId === "number" && Number.isFinite(body.sourceTabId)
      ? Math.trunc(body.sourceTabId)
      : null;

  let activities = normalizeActivities(body.activities);

  let trace = normalizeTraceV2(body.trace, {
    startedAt: body.startedAt,
    completedAt: body.completedAt,
    defaultTabId: sourceTabId ?? -1,
  });

  if (!trace && activities.length > 0) {
    trace = buildTraceFromLegacyActivities(activities, {
      startedAt: body.startedAt,
      completedAt: body.completedAt,
      defaultTabId: sourceTabId ?? -1,
    });
  }

  if (trace && activities.length === 0) {
    activities = activitiesFromRawEvents(trace.rawEvents);
  }

  const processId = randomUUID();
  await saveProcessResult(processId, {
    note: body.note,
    startedAt: body.startedAt,
    completedAt: body.completedAt,
    sourceTabId,
    video:
      body.video && body.video.base64 && body.video.mimeType
        ? {
            base64: body.video.base64,
            mimeType: body.video.mimeType,
          }
        : null,
    activities,
    trace,
  });

  return NextResponse.json({ processId });
}

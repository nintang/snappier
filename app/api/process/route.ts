import {
  activitiesFromRawEvents,
  buildTraceFromLegacyActivities,
  normalizeActivities,
  normalizeTraceV2,
  saveProcessResult,
  saveProcessVideo,
  type ProcessPayload,
} from "@/lib/process-store";
import { randomUUID } from "crypto";
import { NextResponse } from "next/server";

type ProcessRequestBody = Partial<ProcessPayload> & {
  video?: {
    mimeType?: string;
    base64?: string;
  } | null;
};

export async function POST(request: Request) {
  const body = (await request.json()) as ProcessRequestBody;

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
    video: null,
    activities,
    trace,
  });

  if (body.video?.mimeType && typeof body.video.base64 === "string" && body.video.base64.trim()) {
    const videoSaved = await saveProcessVideo(processId, {
      mimeType: body.video.mimeType,
      bytes: new Uint8Array(Buffer.from(body.video.base64, "base64")),
    });
    if (!videoSaved) {
      return NextResponse.json({ error: "Failed to store video" }, { status: 500 });
    }
  }

  return NextResponse.json({ processId });
}

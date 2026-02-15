import {
  activitiesFromRawEvents,
  buildTraceFromLegacyActivities,
  createDefaultProcessAnalysisState,
  normalizeActivities,
  normalizeTraceV2,
  saveProcessResult,
  saveProcessVideo,
  type ProcessPayload,
  type ProcessVideo,
} from "@/lib/process-store";
import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

const MAX_PROCESS_UPLOAD_BYTES = 128 * 1024 * 1024;

type CompleteJsonBody = {
  sourceTabId?: unknown;
  startedAt?: unknown;
  completedAt?: unknown;
  note?: unknown;
  activities?: unknown;
  trace?: unknown;
  uploadedVideo?: unknown;
};

function parseJsonValue(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

function normalizeText(input: unknown, fallback = "") {
  if (typeof input !== "string") return fallback;
  const trimmed = input.trim();
  return trimmed || fallback;
}

function normalizeSourceTabId(input: unknown): number | null {
  if (typeof input === "number" && Number.isFinite(input)) {
    return Math.trunc(input);
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return null;
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) return Math.trunc(numeric);
  }
  return null;
}

function parseMaybeJson(input: unknown): unknown {
  if (typeof input !== "string") return input;
  const trimmed = input.trim();
  if (!trimmed) return null;
  return parseJsonValue(trimmed);
}

function normalizeUploadedVideo(input: unknown): ProcessVideo | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;

  const rawFileName = typeof record.fileName === "string" ? record.fileName : "";
  const safeFileName =
    rawFileName
      .split("/")
      .pop()
      ?.split("\\")
      .pop()
      ?.trim() ?? "";
  if (!safeFileName) return null;

  const sizeRaw = typeof record.sizeBytes === "number" ? record.sizeBytes : Number.NaN;
  if (!Number.isFinite(sizeRaw) || sizeRaw <= 0) return null;

  return {
    fileName: safeFileName.slice(0, 240),
    mimeType: normalizeText(record.mimeType, "video/webm").slice(0, 120) || "video/webm",
    sizeBytes: Math.trunc(sizeRaw),
  };
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const contentType = (request.headers.get("content-type") || "").toLowerCase();

  let videoFile: File | null = null;
  let uploadedVideo: ProcessVideo | null = null;
  let startedAt = "";
  let completedAt = "";
  let note = "Browser recording completed from extension";
  let sourceTabId: number | null = null;
  let rawActivities: unknown = null;
  let rawTrace: unknown = null;

  if (contentType.includes("application/json")) {
    let body: CompleteJsonBody;
    try {
      body = (await request.json()) as CompleteJsonBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    startedAt = normalizeText(body.startedAt);
    completedAt = normalizeText(body.completedAt);
    note = normalizeText(body.note, note);
    sourceTabId = normalizeSourceTabId(body.sourceTabId);
    rawActivities = body.activities ?? null;
    rawTrace = body.trace ?? null;
    uploadedVideo = normalizeUploadedVideo(body.uploadedVideo);
  } else {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch (error: unknown) {
      const contentLengthHeader = request.headers.get("content-length");
      const contentLength = contentLengthHeader ? Number(contentLengthHeader) : Number.NaN;
      const likelyTooLarge = Number.isFinite(contentLength) && contentLength > MAX_PROCESS_UPLOAD_BYTES;
      const fallbackMessage =
        error instanceof Error ? error.message : "Failed to parse request body as FormData.";

      return NextResponse.json(
        {
          error: likelyTooLarge
            ? "Upload exceeds the server body size limit. Reduce file size or increase experimental.middlewareClientMaxBodySize."
            : fallbackMessage,
        },
        { status: likelyTooLarge ? 413 : 400 }
      );
    }

    const rawVideo = formData.get("video");
    videoFile = rawVideo instanceof File ? rawVideo : null;
    startedAt = normalizeText(formData.get("startedAt"));
    completedAt = normalizeText(formData.get("completedAt"));
    note = normalizeText(formData.get("note"), note);
    sourceTabId = normalizeSourceTabId(formData.get("sourceTabId"));
    rawActivities = formData.get("activities");
    rawTrace = formData.get("trace");
  }

  if (!startedAt || !completedAt || (!videoFile && !uploadedVideo)) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  let activities = normalizeActivities(parseMaybeJson(rawActivities));

  let trace = normalizeTraceV2(parseMaybeJson(rawTrace), {
    startedAt,
    completedAt,
    defaultTabId: sourceTabId ?? -1,
  });

  if (!trace && activities.length > 0) {
    trace = buildTraceFromLegacyActivities(activities, {
      startedAt,
      completedAt,
      defaultTabId: sourceTabId ?? -1,
    });
  }

  if (trace && activities.length === 0) {
    activities = activitiesFromRawEvents(trace.rawEvents);
  }

  const processId = randomUUID();
  const savedPayload: ProcessPayload = {
    sourceTabId,
    startedAt,
    completedAt,
    note,
    video: uploadedVideo,
    activities,
    trace,
    aiSteps: null,
    analysis: createDefaultProcessAnalysisState({
      hasVideo: true,
      hasAiSteps: false,
      timestamp: completedAt,
    }),
  };
  await saveProcessResult(processId, savedPayload, userId);

  if (videoFile) {
    const videoSaved = await saveProcessVideo(
      processId,
      {
        mimeType: videoFile.type || "video/webm",
        bytes: new Uint8Array(await videoFile.arrayBuffer()),
      },
      userId
    );
    if (!videoSaved) {
      return NextResponse.json({ error: "Failed to store video" }, { status: 500 });
    }
  }

  return NextResponse.json({ processId });
}

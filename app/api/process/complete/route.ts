import { saveProcessResult } from "@/lib/process-store";
import { randomUUID } from "crypto";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const formData = await request.formData();
  const videoFile = formData.get("video");
  const startedAt = String(formData.get("startedAt") || "");
  const completedAt = String(formData.get("completedAt") || "");
  const note = String(formData.get("note") || "Browser recording completed from extension");
  const sourceTabRaw = String(formData.get("sourceTabId") || "");

  if (!(videoFile instanceof File) || !startedAt || !completedAt) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  const sourceTabNumeric = Number(sourceTabRaw);
  const sourceTabId = Number.isFinite(sourceTabNumeric) ? sourceTabNumeric : null;

  const videoBytes = await videoFile.arrayBuffer();
  const base64 = Buffer.from(videoBytes).toString("base64");

  const processId = randomUUID();
  await saveProcessResult(processId, {
    sourceTabId,
    startedAt,
    completedAt,
    note,
    video: {
      mimeType: videoFile.type || "video/webm",
      base64,
    },
  });

  return NextResponse.json({ processId });
}

import { NextResponse } from "next/server";

import { analyzeVideoWithGemini } from "@/lib/video-understanding";

export const runtime = "nodejs";

function statusForErrorMessage(message: string) {
  const text = message.toLowerCase();
  if (text.includes("missing gemini_api_key")) return 500;
  if (text.includes("timed out")) return 504;
  if (text.includes("could not be parsed")) return 502;
  if (text.includes("empty response")) return 502;
  if (text.includes("failed to process")) return 502;
  return 500;
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const video = formData.get("video");
    const promptValue = formData.get("prompt");

    if (!(video instanceof File)) {
      return NextResponse.json({ error: "Missing video file." }, { status: 400 });
    }

    if (video.size === 0) {
      return NextResponse.json({ error: "Uploaded video is empty." }, { status: 400 });
    }

    const prompt = typeof promptValue === "string" ? promptValue.trim() : "";
    const analysis = await analyzeVideoWithGemini({
      videoFile: video,
      prompt,
    });

    return NextResponse.json({
      ok: true,
      model: analysis.model,
      steps: analysis.steps,
      rawText: analysis.rawText,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to analyze video.";
    return NextResponse.json({ error: message }, { status: statusForErrorMessage(message) });
  }
}

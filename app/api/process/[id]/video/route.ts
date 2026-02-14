import { saveProcessVideo } from "@/lib/process-store";
import { NextResponse } from "next/server";

type Params = {
  params: Promise<{ id: string }>;
};

export async function POST(request: Request, context: Params) {
  const { id } = await context.params;
  const formData = await request.formData();
  const videoFile = formData.get("video");

  if (!(videoFile instanceof File)) {
    return NextResponse.json({ error: "Missing video file" }, { status: 400 });
  }

  const bytes = await videoFile.arrayBuffer();
  const base64 = Buffer.from(bytes).toString("base64");
  const saved = await saveProcessVideo(id, {
    mimeType: videoFile.type || "video/webm",
    base64,
  });

  if (!saved) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}

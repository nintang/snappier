import { getProcessResult, saveProcessVideo } from "@/lib/process-store";
import { NextResponse } from "next/server";

type Params = {
  params: Promise<{ id: string }>;
};

export async function GET(_: Request, context: Params) {
  const { id } = await context.params;
  const payload = await getProcessResult(id);

  if (!payload || !payload.video) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }

  const bytes = Buffer.from(payload.video.base64, "base64");
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": payload.video.mimeType || "video/webm",
      "Cache-Control": "no-store",
    },
  });
}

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

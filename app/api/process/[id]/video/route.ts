import { getProcessVideoData, saveProcessVideo } from "@/lib/process-store";
import { NextResponse } from "next/server";

type Params = {
  params: Promise<{ id: string }>;
};

export async function GET(_: Request, context: Params) {
  const { id } = await context.params;
  const videoData = await getProcessVideoData(id);
  if (!videoData) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }

  return new Response(videoData.bytes, {
    status: 200,
    headers: {
      "Content-Type": videoData.mimeType || "video/webm",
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
  const saved = await saveProcessVideo(id, {
    mimeType: videoFile.type || "video/webm",
    bytes: new Uint8Array(bytes),
  });

  if (!saved) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}

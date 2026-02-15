import { getProcessResult, getProcessVideoData, saveProcessVideo } from "@/lib/process-store";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

type Params = {
  params: Promise<{ id: string }>;
};

const SIGNED_DOWNLOAD_EXPIRY_SECONDS = 5 * 60;

function normalizeOwnerScope(ownerId?: string | null): string | null {
  if (typeof ownerId !== "string") return null;
  const trimmed = ownerId.trim();
  if (!trimmed) return null;
  const safe = trimmed.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 160);
  return safe || null;
}

function isR2Configured() {
  // Mirrors lib/storage-backend.ts so we don't generate signed URLs when the app
  // is using local disk storage in development.
  if (process.env.NODE_ENV !== "production" && process.env.USE_R2 !== "1") {
    return false;
  }
  return Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      process.env.R2_BUCKET_NAME,
  );
}

function createR2Client() {
  return new S3Client({
    region: "auto",
    endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID!,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    },
  });
}

export async function GET(_: Request, context: Params) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;

  // Prefer redirecting to a signed R2 URL when configured so the browser can
  // stream/range-request the video without us proxying it through Next.
  if (isR2Configured()) {
    const payload = await getProcessResult(id, userId);
    const video = payload?.video ?? null;
    if (!video) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 });
    }

    const ownerScope = normalizeOwnerScope(userId);
    if (!ownerScope) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
      const key = `videos/${ownerScope}/${video.fileName}`;
      const client = createR2Client();
      const command = new GetObjectCommand({
        Bucket: process.env.R2_BUCKET_NAME!,
        Key: key,
        ResponseContentType: video.mimeType || "video/webm",
      });
      const downloadUrl = await getSignedUrl(client, command, {
        expiresIn: SIGNED_DOWNLOAD_EXPIRY_SECONDS,
      });
      return NextResponse.redirect(downloadUrl, { status: 302 });
    } catch (error) {
      console.error("[api/process/[id]/video] failed to sign download URL:", error);
      return NextResponse.json({ error: "Failed to fetch video" }, { status: 500 });
    }
  }

  const videoData = await getProcessVideoData(id, userId);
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
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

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
  }, userId);

  if (!saved) {
    return NextResponse.json({ error: "Process not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}

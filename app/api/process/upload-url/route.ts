import { randomUUID } from "crypto";

import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const SIGNED_UPLOAD_EXPIRY_SECONDS = 15 * 60;
const MAX_DIRECT_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1GB
export const runtime = "nodejs";

type UploadUrlRequestBody = {
  fileName?: unknown;
  mimeType?: unknown;
  sizeBytes?: unknown;
};

function normalizeOwnerScope(ownerId?: string | null): string | null {
  if (typeof ownerId !== "string") return null;
  const trimmed = ownerId.trim();
  if (!trimmed) return null;
  const safe = trimmed.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 160);
  return safe || null;
}

function extensionFromMimeType(mimeType: string) {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes("mp4")) return "mp4";
  if (normalized.includes("ogg")) return "ogv";
  return "webm";
}

function normalizeMimeType(input: unknown): string {
  if (typeof input !== "string") return "video/webm";
  const trimmed = input.trim().toLowerCase();
  if (!trimmed.startsWith("video/")) return "video/webm";
  return trimmed.slice(0, 120) || "video/webm";
}

function normalizeSizeBytes(input: unknown): number | null {
  if (typeof input !== "number" || !Number.isFinite(input)) return null;
  const value = Math.trunc(input);
  if (value <= 0 || value > MAX_DIRECT_UPLOAD_BYTES) return null;
  return value;
}

function isR2Configured() {
  // Keep local-only demos self-contained unless explicitly opting into R2.
  // This mirrors lib/storage-backend.ts so direct uploads don't produce
  // process records that reference R2 objects the app won't read back.
  if (process.env.NODE_ENV !== "production" && process.env.USE_R2 !== "1") {
    return false;
  }
  return Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      process.env.R2_BUCKET_NAME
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

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isR2Configured()) {
    return NextResponse.json(
      {
        error:
          process.env.NODE_ENV !== "production" && process.env.USE_R2 !== "1"
            ? "Direct upload is unavailable. Set USE_R2=1 (and R2_* env vars) to enable R2 storage in development."
            : "Direct upload is unavailable. R2 storage is not configured.",
      },
      { status: 503 }
    );
  }

  let body: UploadUrlRequestBody;
  try {
    body = (await request.json()) as UploadUrlRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const mimeType = normalizeMimeType(body.mimeType);
  const sizeBytes = normalizeSizeBytes(body.sizeBytes);
  if (!sizeBytes) {
    return NextResponse.json(
      { error: `sizeBytes must be between 1 and ${MAX_DIRECT_UPLOAD_BYTES}.` },
      { status: 400 }
    );
  }

  const ownerScope = normalizeOwnerScope(userId);
  if (!ownerScope) {
    return NextResponse.json({ error: "Invalid user scope for upload." }, { status: 400 });
  }

  const extension = extensionFromMimeType(mimeType);
  const fileName = `${randomUUID()}.${extension}`;
  const key = `videos/${ownerScope}/${fileName}`;

  let uploadUrl = "";
  try {
    const client = createR2Client();
    const command = new PutObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME!,
      Key: key,
      ContentType: mimeType,
      Metadata:
        typeof body.fileName === "string" ? { original_filename: body.fileName.slice(0, 180) } : undefined,
    });
    uploadUrl = await getSignedUrl(client, command, {
      expiresIn: SIGNED_UPLOAD_EXPIRY_SECONDS,
    });
  } catch (error) {
    console.error("[api/process/upload-url] failed to sign upload URL:", error);
    return NextResponse.json({ error: "Failed to prepare direct upload URL." }, { status: 500 });
  }

  return NextResponse.json({
    uploadUrl,
    method: "PUT",
    headers: {
      "Content-Type": mimeType,
    },
    uploadedVideo: {
      fileName,
      mimeType,
      sizeBytes,
    },
    expiresInSeconds: SIGNED_UPLOAD_EXPIRY_SECONDS,
  });
}

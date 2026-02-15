import OpenAI from "openai";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Transcript, TranscriptSegment } from "@/lib/process-store";

const STORE_DIR = path.join(process.cwd(), ".process-store");
const VIDEO_DIR = path.join(STORE_DIR, "videos");
const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB Whisper limit

export async function transcribeAudio(
  videoFileName: string
): Promise<Transcript | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  const filePath = path.join(VIDEO_DIR, path.basename(videoFileName));
  let fileBuffer: Buffer;
  try {
    fileBuffer = await readFile(filePath);
  } catch {
    return null;
  }

  if (fileBuffer.byteLength === 0) return null;
  if (fileBuffer.byteLength > MAX_FILE_SIZE_BYTES) {
    console.warn(
      `[transcribeAudio] File ${videoFileName} is ${fileBuffer.byteLength} bytes, exceeds 25MB Whisper limit. Skipping.`
    );
    return null;
  }

  const openai = new OpenAI({ apiKey });

  const file = new File([fileBuffer], path.basename(videoFileName), {
    type: videoFileName.endsWith(".webm") ? "video/webm" : "video/mp4",
  });

  const response = await openai.audio.transcriptions.create({
    model: "whisper-1",
    file,
    response_format: "verbose_json",
    timestamp_granularities: ["segment"],
  });

  const fullText = response.text || "";
  if (!fullText.trim()) return null;

  const segments: TranscriptSegment[] = [];
  if (response.segments) {
    for (const seg of response.segments) {
      segments.push({
        startMs: Math.round((seg.start ?? 0) * 1000),
        endMs: Math.round((seg.end ?? 0) * 1000),
        text: (seg.text ?? "").trim(),
      });
    }
  }

  return { fullText, segments };
}

import OpenAI from "openai";
import type { Transcript, TranscriptSegment } from "@/lib/process-store";
import { extractAudioToMp3 } from "@/lib/audio-convert";

export type TranscribeOptions = {
  /** Video or audio file bytes */
  bytes: ArrayBuffer | Uint8Array;
  /** MIME type (e.g. video/webm, audio/mpeg) */
  mimeType?: string;
  /** File name for the API (e.g. recording.webm) */
  fileName?: string;
};

type WhisperSegment = {
  id: number;
  start: number;
  end: number;
  text: string;
};

type WhisperVerboseResponse = {
  text?: string;
  segments?: WhisperSegment[];
  duration?: number;
};

/**
 * Transcribes video/audio using OpenAI Whisper API.
 * Returns null if OPENAI_API_KEY is missing, the file has no audio, or transcription fails.
 */
export async function transcribeWithWhisper(
  options: TranscribeOptions
): Promise<Transcript | null> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    return null;
  }

  const bytes =
    options.bytes instanceof ArrayBuffer
      ? new Uint8Array(options.bytes)
      : options.bytes;
  const fileName = options.fileName || "recording.webm";
  const mimeType = (options.mimeType || "video/webm").toLowerCase();

  const openai = new OpenAI({ apiKey });

  const isWebm = mimeType.includes("webm");
  let fileToSend: File;

  if (isWebm && bytes.byteLength > 0) {
    const mp3Bytes = await extractAudioToMp3(bytes, "webm");
    if (!mp3Bytes || mp3Bytes.length === 0) {
      return null;
    }
    fileToSend = new File(
      [new Uint8Array(mp3Bytes) as BlobPart],
      "audio.mp3",
      { type: "audio/mpeg" }
    );
  } else {
    fileToSend = new File(
      [new Uint8Array(bytes) as BlobPart],
      fileName,
      { type: mimeType }
    );
  }

  try {
    const response = await openai.audio.transcriptions.create({
      file: fileToSend,
      model: "whisper-1",
      response_format: "verbose_json",
      timestamp_granularities: ["segment"],
    });

    const data = response as unknown as WhisperVerboseResponse;
    const fullText = (data.text || "").trim();
    const rawSegments = data.segments ?? [];

    if (!fullText && rawSegments.length === 0) {
      return null;
    }

    const segments: TranscriptSegment[] = rawSegments
      .filter((s) => s.text && typeof s.start === "number" && typeof s.end === "number")
      .map((s) => ({
        startMs: Math.max(0, Math.round(s.start * 1000)),
        endMs: Math.max(0, Math.round(s.end * 1000)),
        text: String(s.text).trim(),
      }))
      .filter((s) => s.text.length > 0);

    return {
      fullText: fullText || segments.map((s) => s.text).join(" ").trim(),
      segments,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const isDecodeError = msg.includes("could not be decoded") || msg.includes("format is not supported");
    if (isDecodeError) {
      console.warn(
        "[transcription] Skipped: Recording format not supported by Whisper. " +
          "Use Chrome/Edge and enable audio when recording."
      );
    } else {
      console.warn("[transcription] Whisper failed:", msg);
    }
    return null;
  }
}

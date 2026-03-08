import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "fluent-ffmpeg";
import ffmpegPath from "ffmpeg-static";

/**
 * Extracts audio from WebM (or other video) to MP3 using FFmpeg.
 * Returns MP3 bytes, or null if conversion fails (e.g. no audio track).
 */
export async function extractAudioToMp3(
  bytes: Uint8Array,
  inputExt = "webm"
): Promise<Uint8Array | null> {
  if (!ffmpegPath) {
    console.warn("[audio-convert] ffmpeg-static not available");
    return null;
  }

  ffmpeg.setFfmpegPath(ffmpegPath);

  const dir = await mkdtemp(join(tmpdir(), "snappier-audio-"));
  const inputPath = join(dir, `input.${inputExt}`);
  const outputPath = join(dir, "output.mp3");

  try {
    await writeFile(inputPath, bytes);

    await new Promise<void>((resolve, reject) => {
      ffmpeg(inputPath)
        .noVideo()
        .audioCodec("libmp3lame")
        .audioBitrate(128)
        .format("mp3")
        .on("end", () => resolve())
        .on("error", reject)
        .save(outputPath);
    });

    let mp3Bytes: Buffer;
    try {
      mp3Bytes = await readFile(outputPath);
    } catch {
      return null;
    }
    if (mp3Bytes.length === 0) return null;
    return new Uint8Array(mp3Bytes);
  } catch (error) {
    console.warn("[audio-convert] FFmpeg failed:", error instanceof Error ? error.message : error);
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

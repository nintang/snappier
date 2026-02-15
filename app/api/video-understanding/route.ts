import { GoogleGenAI, createPartFromUri, createUserContent } from "@google/genai";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const DEFAULT_MODEL_NAME = "gemini-3-pro-preview";
const FILE_POLL_INTERVAL_MS = 4000;
const FILE_POLL_TIMEOUT_MS = 6 * 60 * 1000;

type VideoStep = {
  title: string;
  intent: string;
  ui_action: string;
  target: string;
  evidence: string;
};

const BASE_PROMPT = `
You are analyzing a screen recording of a person using Google Chrome.
Output only JSON.
Return a JSON array. Each array item must follow this exact shape:
{
  "title": string,
  "intent": string,
  "ui_action": string,
  "target": string,
  "evidence": string
}

Rules:
- Keep steps in strict chronological order.
- Be concrete and specific about the visible UI.
- Use action-oriented phrasing for "ui_action" (clicked, typed, opened, switched tab, submitted).
- In "target", include page/app context when available (for example: "Google Search results page, search box").
- In "evidence", cite what was visually observed in the video.
- If something is unclear, state uncertainty explicitly in "evidence".
`.trim();

function normalizeStep(value: unknown): VideoStep | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const step = value as Record<string, unknown>;
  const title = typeof step.title === "string" ? step.title.trim() : "";
  const intent = typeof step.intent === "string" ? step.intent.trim() : "";
  const uiAction = typeof step.ui_action === "string" ? step.ui_action.trim() : "";
  const target = typeof step.target === "string" ? step.target.trim() : "";
  const evidence = typeof step.evidence === "string" ? step.evidence.trim() : "";

  if (!title && !intent && !uiAction && !target && !evidence) {
    return null;
  }

  return {
    title: title || "Untitled step",
    intent,
    ui_action: uiAction,
    target,
    evidence,
  };
}

function parseSteps(rawText: string): VideoStep[] | null {
  const candidates: string[] = [rawText.trim()];
  const fencedMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch?.[1]) {
    candidates.push(fencedMatch[1].trim());
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate) as unknown;
      const parsedArray = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && Array.isArray((parsed as { steps?: unknown }).steps)
          ? ((parsed as { steps: unknown[] }).steps as unknown[])
          : null;

      if (!parsedArray) continue;
      const normalized = parsedArray.map(normalizeStep).filter((step): step is VideoStep => Boolean(step));
      if (normalized.length > 0) {
        return normalized;
      }
    } catch {
      // Ignore parse attempts and try the next candidate.
    }
  }

  return null;
}

export async function POST(request: Request) {
  let uploadedFileName: string | null = null;
  try {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        {
          error: "Missing GEMINI_API_KEY. Add it to your environment before running this demo.",
        },
        { status: 500 }
      );
    }
    const model = process.env.GEMINI_VIDEO_MODEL?.trim() || DEFAULT_MODEL_NAME;

    const formData = await request.formData();
    const video = formData.get("video");
    const promptValue = formData.get("prompt");

    if (!(video instanceof File)) {
      return NextResponse.json({ error: "Missing video file." }, { status: 400 });
    }

    if (video.size === 0) {
      return NextResponse.json({ error: "Uploaded video is empty." }, { status: 400 });
    }

    const customPrompt = typeof promptValue === "string" ? promptValue.trim() : "";
    const prompt = customPrompt ? `${BASE_PROMPT}\n\nAdditional instructions:\n${customPrompt}` : BASE_PROMPT;
    const mimeType = video.type || "video/mp4";

    const ai = new GoogleGenAI({ apiKey });
    const uploaded = await ai.files.upload({
      file: video,
      config: {
        mimeType,
        displayName: video.name,
      },
    });
    uploadedFileName = uploaded.name ?? null;

    if (!uploadedFileName) {
      return NextResponse.json({ error: "Gemini file upload returned no file name." }, { status: 502 });
    }

    const startedAt = Date.now();
    let processed = uploaded;
    while (!processed.state || processed.state !== "ACTIVE") {
      if (processed.state === "FAILED") {
        const statusMessage = processed.error?.message?.trim();
        return NextResponse.json(
          {
            error: statusMessage || "Gemini failed to process the uploaded video.",
          },
          { status: 502 }
        );
      }

      if (Date.now() - startedAt > FILE_POLL_TIMEOUT_MS) {
        return NextResponse.json(
          {
            error: "Timed out waiting for Gemini to process the uploaded video.",
          },
          { status: 504 }
        );
      }

      await new Promise((resolve) => setTimeout(resolve, FILE_POLL_INTERVAL_MS));
      processed = await ai.files.get({ name: uploadedFileName });
    }

    if (!processed.uri) {
      return NextResponse.json({ error: "Gemini processed the file but did not return a URI." }, { status: 502 });
    }

    const response = await ai.models.generateContent({
      model,
      contents: createUserContent([
        createPartFromUri(processed.uri, processed.mimeType || mimeType),
        prompt,
      ]),
      config: {
        temperature: 0.2,
      },
    });

    const rawText = typeof response.text === "string" ? response.text.trim() : "";

    if (!rawText) {
      return NextResponse.json(
        {
          error: "Gemini returned an empty response.",
        },
        { status: 502 }
      );
    }

    const steps = parseSteps(rawText);

    if (!steps || steps.length === 0) {
      return NextResponse.json(
        {
          error: "Model returned a response that could not be parsed as steps JSON.",
          rawText,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      model,
      steps,
      rawText,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Failed to analyze video.",
      },
      { status: 500 }
    );
  } finally {
    if (uploadedFileName) {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (apiKey) {
        try {
          const ai = new GoogleGenAI({ apiKey });
          await ai.files.delete({ name: uploadedFileName });
        } catch {
          // Best effort cleanup only.
        }
      }
    }
  }
}

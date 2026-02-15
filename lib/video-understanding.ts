import { GoogleGenAI, createPartFromUri, createUserContent } from "@google/genai";

import type { AiWorkflowStep } from "@/lib/process-store";

const DEFAULT_MODEL_NAME = "gemini-3-pro-preview";
const FILE_POLL_INTERVAL_MS = 4_000;
const FILE_POLL_TIMEOUT_MS = 6 * 60 * 1_000;

const BASE_PROMPT = `
You are analyzing a screen recording of a person using Google Chrome.
Output only JSON.
Return a JSON array. Each array item must follow this exact shape:
{
  "title": string,
  "intent": string,
  "ui_action": string,
  "target": string,
  "evidence": string,
  "start_timestamp": string,
  "end_timestamp": string,
  "confidence": number,
  "page_url": string | null
}

Rules:
- Keep steps in strict chronological order.
- Be concrete and specific about the visible UI.
- Use action-oriented phrasing for "ui_action" (clicked, typed, opened, switched tab, submitted).
- In "target", include page/app context when available (for example: "Google Search results page, search box").
- In "evidence", cite what was visually observed in the video.
- Use "start_timestamp" and "end_timestamp" in mm:ss or hh:mm:ss format. If exact times are uncertain, provide best estimates.
- Set "confidence" between 0 and 1.
- Use "page_url" only when a URL is clearly visible in the browser UI; otherwise use null.
- If something is unclear, state uncertainty explicitly in "evidence".
`.trim();

export type VideoUnderstandingStep = {
  title: string;
  intent: string;
  ui_action: string;
  target: string;
  evidence: string;
  start_timestamp: string;
  end_timestamp: string;
  startMs: number | null;
  endMs: number | null;
  confidence: number | null;
  page_url: string | null;
};

export type AnalyzeVideoOptions = {
  videoFile: File;
  prompt?: string;
  model?: string;
  onProgress?: (event: VideoAnalysisProgressEvent) => void | Promise<void>;
};

export type AnalyzeVideoResult = {
  model: string;
  rawText: string;
  steps: VideoUnderstandingStep[];
};

export type VideoAnalysisProgressEvent = {
  stage: "uploading" | "processing" | "generating";
  progress: number;
  message: string;
};

function normalizeText(value: unknown) {
  if (typeof value !== "string") return "";
  return value.trim();
}

function normalizeNullableUrl(value: unknown) {
  const text = normalizeText(value);
  if (!text) return null;
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeConfidence(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.min(1, value));
  }

  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;

  const percent = text.endsWith("%");
  const numeric = Number(percent ? text.slice(0, -1) : text);
  if (!Number.isFinite(numeric)) return null;
  const normalized = percent || numeric > 1 ? numeric / 100 : numeric;
  return Math.max(0, Math.min(1, normalized));
}

function parseTimestampToMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value < 0) return null;
    // Heuristic: very small numeric values are likely seconds.
    return value <= 24 * 60 * 60 ? Math.round(value * 1_000) : Math.round(value);
  }

  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  if (!text) return null;

  if (/^\d+(\.\d+)?$/.test(text)) {
    return Math.round(Number(text) * 1_000);
  }

  const timeMatch = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/);
  if (timeMatch) {
    const first = Number(timeMatch[1]);
    const second = Number(timeMatch[2]);
    const third = timeMatch[3] ? Number(timeMatch[3]) : null;
    const millisRaw = timeMatch[4] ? Number(timeMatch[4].padEnd(3, "0")) : 0;

    if (third === null) {
      return Math.round((first * 60 + second) * 1_000 + millisRaw);
    }
    return Math.round((first * 3_600 + second * 60 + third) * 1_000 + millisRaw);
  }

  const unitMatch = text.match(
    /^(\d+(?:\.\d+)?)\s*(ms|msec|millisecond|milliseconds|s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)$/
  );
  if (unitMatch) {
    const amount = Number(unitMatch[1]);
    const unit = unitMatch[2];
    if (!Number.isFinite(amount) || amount < 0) return null;
    if (unit === "ms" || unit === "msec" || unit === "millisecond" || unit === "milliseconds") {
      return Math.round(amount);
    }
    if (unit === "m" || unit === "min" || unit === "mins" || unit === "minute" || unit === "minutes") {
      return Math.round(amount * 60_000);
    }
    if (unit === "h" || unit === "hr" || unit === "hrs" || unit === "hour" || unit === "hours") {
      return Math.round(amount * 3_600_000);
    }
    return Math.round(amount * 1_000);
  }

  const compound = text.match(
    /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?)?)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:in(?:ute)?s?)?)?\s*(?:(\d+(?:\.\d+)?)\s*s(?:ec(?:ond)?s?)?)?$/
  );
  if (compound && (compound[1] || compound[2] || compound[3])) {
    const hours = Number(compound[1] || 0);
    const minutes = Number(compound[2] || 0);
    const seconds = Number(compound[3] || 0);
    return Math.round((hours * 3_600 + minutes * 60 + seconds) * 1_000);
  }

  return null;
}

function normalizeStep(value: unknown): VideoUnderstandingStep | null {
  if (!value || typeof value !== "object") return null;

  const raw = value as Record<string, unknown>;
  const title = normalizeText(raw.title) || "Untitled step";
  const intent = normalizeText(raw.intent);
  const uiAction = normalizeText(raw.ui_action ?? raw.uiAction);
  const target = normalizeText(raw.target);
  const evidence = normalizeText(raw.evidence);

  const startTimestamp =
    normalizeText(raw.start_timestamp ?? raw.startTimestamp ?? raw.timestamp ?? raw.time) || "";
  const endTimestamp =
    normalizeText(raw.end_timestamp ?? raw.endTimestamp ?? raw.end_time ?? raw.endTime) || "";

  const startMs =
    parseTimestampToMs(raw.start_ms ?? raw.startMs) ?? parseTimestampToMs(startTimestamp);
  const endMs = parseTimestampToMs(raw.end_ms ?? raw.endMs) ?? parseTimestampToMs(endTimestamp);
  const confidence = normalizeConfidence(raw.confidence);
  const pageUrl = normalizeNullableUrl(raw.page_url ?? raw.pageUrl ?? raw.url);

  if (!title && !intent && !uiAction && !target && !evidence) {
    return null;
  }

  const normalizedStart = startMs !== null ? Math.max(0, Math.trunc(startMs)) : null;
  const normalizedEndRaw = endMs !== null ? Math.max(0, Math.trunc(endMs)) : null;
  const normalizedEnd =
    normalizedStart !== null && normalizedEndRaw !== null
      ? Math.max(normalizedStart, normalizedEndRaw)
      : normalizedEndRaw;

  return {
    title,
    intent,
    ui_action: uiAction,
    target,
    evidence,
    start_timestamp: startTimestamp,
    end_timestamp: endTimestamp,
    startMs: normalizedStart,
    endMs: normalizedEnd,
    confidence,
    page_url: pageUrl,
  };
}

function parseSteps(rawText: string): VideoUnderstandingStep[] | null {
  const candidates: string[] = [rawText.trim()];
  const fencedMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch?.[1]) candidates.push(fencedMatch[1].trim());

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
      const normalized = parsedArray
        .map(normalizeStep)
        .filter((step): step is VideoUnderstandingStep => Boolean(step));
      if (normalized.length > 0) return normalized;
    } catch {
      // Ignore parse attempt and try next candidate.
    }
  }

  return null;
}

function appendPrompt(basePrompt: string, customPrompt?: string) {
  const extra = normalizeText(customPrompt);
  if (!extra) return basePrompt;
  return `${basePrompt}\n\nAdditional instructions:\n${extra}`;
}

function inferKind(step: VideoUnderstandingStep) {
  const text = `${step.ui_action} ${step.intent} ${step.title}`.toLowerCase();

  if (text.includes("switch tab")) return "Switch Tab";
  if (text.includes("search")) return "Search";
  if (text.includes("submit") || text.includes("send")) return "Submit";
  if (
    text.includes("type") ||
    text.includes("enter") ||
    text.includes("input") ||
    text.includes("fill")
  ) {
    return "Type";
  }
  if (
    text.includes("navigate") ||
    text.includes("open") ||
    text.includes("visit") ||
    text.includes("go to")
  ) {
    return "Navigate";
  }
  if (
    text.includes("click") ||
    text.includes("tap") ||
    text.includes("select") ||
    text.includes("choose")
  ) {
    return "Click";
  }
  return "Action";
}

function buildDescription(step: VideoUnderstandingStep) {
  const actionText = step.ui_action || step.intent || step.title || "Recorded action";
  const normalizedAction =
    actionText.charAt(0).toUpperCase() + actionText.slice(1);
  const targetPart = step.target ? ` on "${step.target}"` : "";

  let urlPart = "";
  if (step.page_url) {
    try {
      const parsed = new URL(step.page_url);
      urlPart = ` at "${parsed.hostname}${parsed.pathname}"`;
    } catch {
      urlPart = ` at "${step.page_url}"`;
    }
  }

  return `${normalizedAction}${targetPart}${urlPart}.`;
}

export function mapVideoStepsToAiWorkflowSteps(
  steps: VideoUnderstandingStep[]
): AiWorkflowStep[] {
  let cursorMs = 0;

  return steps.map((step, index) => {
    const inferredStart =
      step.startMs !== null ? step.startMs : Math.max(0, cursorMs);
    const inferredEnd =
      step.endMs !== null ? Math.max(inferredStart, step.endMs) : inferredStart + 1_000;

    cursorMs = Math.max(cursorMs, inferredEnd);

    return {
      kind: inferKind(step),
      title: step.title || `Step ${index + 1}`,
      description: buildDescription(step),
      startMs: inferredStart,
      endMs: inferredEnd,
      confidence: step.confidence ?? undefined,
      pageUrl: step.page_url ?? undefined,
      intent: step.intent || undefined,
      uiAction: step.ui_action || undefined,
      target: step.target || undefined,
      evidence: step.evidence || undefined,
    } satisfies AiWorkflowStep;
  });
}

export async function analyzeVideoWithGemini(
  options: AnalyzeVideoOptions
): Promise<AnalyzeVideoResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY. Add it to your environment before running video analysis.");
  }

  const model = options.model?.trim() || process.env.GEMINI_VIDEO_MODEL?.trim() || DEFAULT_MODEL_NAME;
  const mimeType = options.videoFile.type || "video/mp4";
  const prompt = appendPrompt(BASE_PROMPT, options.prompt);

  const ai = new GoogleGenAI({ apiKey });
  let uploadedFileName: string | null = null;
  const emitProgress = async (event: VideoAnalysisProgressEvent) => {
    if (!options.onProgress) return;
    await options.onProgress(event);
  };

  try {
    await emitProgress({
      stage: "uploading",
      progress: 20,
      message: "Uploading video to Gemini...",
    });

    const uploaded = await ai.files.upload({
      file: options.videoFile,
      config: {
        mimeType,
        displayName: options.videoFile.name || "uploaded-video",
      },
    });
    uploadedFileName = uploaded.name ?? null;
    if (!uploadedFileName) {
      throw new Error("Gemini file upload returned no file name.");
    }

    const startedAt = Date.now();
    let processed = uploaded;
    await emitProgress({
      stage: "processing",
      progress: 30,
      message: "Video uploaded. Waiting for Gemini file processing...",
    });

    while (!processed.state || processed.state !== "ACTIVE") {
      if (processed.state === "FAILED") {
        const statusMessage = processed.error?.message?.trim();
        throw new Error(statusMessage || "Gemini failed to process the uploaded video.");
      }

      if (Date.now() - startedAt > FILE_POLL_TIMEOUT_MS) {
        throw new Error("Timed out waiting for Gemini to process the uploaded video.");
      }

      const elapsed = Date.now() - startedAt;
      const ratio = Math.max(0, Math.min(1, elapsed / FILE_POLL_TIMEOUT_MS));
      const progress = Math.max(30, Math.min(80, 30 + Math.round(ratio * 50)));
      const stateLabel = processed.state || "PROCESSING";
      await emitProgress({
        stage: "processing",
        progress,
        message: `Gemini file processing (${stateLabel.toLowerCase()})...`,
      });

      await new Promise((resolve) => setTimeout(resolve, FILE_POLL_INTERVAL_MS));
      processed = await ai.files.get({ name: uploadedFileName });
    }

    if (!processed.uri) {
      throw new Error("Gemini processed the file but did not return a URI.");
    }

    await emitProgress({
      stage: "generating",
      progress: 90,
      message: "Generating structured workflow steps...",
    });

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
      throw new Error("Gemini returned an empty response.");
    }

    const steps = parseSteps(rawText);
    if (!steps || steps.length === 0) {
      throw new Error("Model returned a response that could not be parsed as steps JSON.");
    }

    await emitProgress({
      stage: "generating",
      progress: 95,
      message: "Finalizing analysis output...",
    });

    return {
      model,
      rawText,
      steps,
    };
  } finally {
    if (uploadedFileName) {
      try {
        await ai.files.delete({ name: uploadedFileName });
      } catch {
        // Best effort cleanup only.
      }
    }
  }
}

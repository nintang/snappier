"use client";

import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { AppHeader } from "@/components/ui/AppHeader";
import styles from "./VideoUnderstandingDemo.module.css";

type VideoStep = {
  title: string;
  intent: string;
  ui_action: string;
  target: string;
  evidence: string;
  start_timestamp?: string;
  end_timestamp?: string;
  startMs?: number | null;
  endMs?: number | null;
  confidence?: number | null;
  page_url?: string | null;
};

type AnalyzeResponse = {
  ok?: boolean;
  model?: string;
  steps?: VideoStep[];
  rawText?: string;
  error?: string;
};

const DEFAULT_PROMPT =
  "Focus on what the user did in Chrome. Call out the exact page context, fields clicked, text entered, and navigation intent.";

export function VideoUnderstandingDemo() {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [customPrompt, setCustomPrompt] = useState(DEFAULT_PROMPT);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalyzeResponse | null>(null);

  const fileMeta = useMemo(() => {
    if (!videoFile) return null;
    const mb = videoFile.size / 1024 / 1024;
    return `${videoFile.name} • ${mb.toFixed(2)}MB`;
  }, [videoFile]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const onVideoChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0] ?? null;
    setError(null);
    setResult(null);
    setVideoFile(selected);

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl(selected ? URL.createObjectURL(selected) : null);
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!videoFile) {
      setError("Pick a video file first.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    setResult(null);

    try {
      const formData = new FormData();
      formData.append("video", videoFile);
      formData.append("prompt", customPrompt);

      const response = await fetch("/api/video-understanding", {
        method: "POST",
        body: formData,
      });
      const body = (await response.json()) as AnalyzeResponse;

      if (!response.ok) {
        throw new Error(body.error || `Request failed with status ${response.status}`);
      }

      if (!Array.isArray(body.steps) || body.steps.length === 0) {
        throw new Error("No steps returned from the model.");
      }

      setResult(body);
    } catch (requestError: unknown) {
      setError(requestError instanceof Error ? requestError.message : "Failed to analyze video.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className={styles.page}>
      <AppHeader activeNav="start" />
      <main className={styles.main}>
        <section className={styles.intro}>
          <p className={styles.kicker}>Standalone Demo</p>
          <h1 className={styles.title}>Video Understanding</h1>
          <p className={styles.subtitle}>
            Upload a Chrome recording and get a step-by-step breakdown of user actions.
          </p>
        </section>

        <section className={styles.panel}>
          <form className={styles.form} onSubmit={onSubmit}>
            <label className={styles.label} htmlFor="video">
              Video
            </label>
            <input
              id="video"
              className={styles.fileInput}
              type="file"
              accept="video/*"
              onChange={onVideoChange}
              disabled={isSubmitting}
            />
            {fileMeta && <p className={styles.meta}>{fileMeta}</p>}

            <label className={styles.label} htmlFor="prompt">
              Extra prompt
            </label>
            <textarea
              id="prompt"
              className={styles.textarea}
              value={customPrompt}
              onChange={(event) => setCustomPrompt(event.target.value)}
              rows={4}
              disabled={isSubmitting}
            />

            <div className={styles.actions}>
              <button className={styles.submit} type="submit" disabled={isSubmitting || !videoFile}>
                {isSubmitting ? "Analyzing..." : "Analyze Video"}
              </button>
              <Link href="/start" className={styles.backLink}>
                Back to Start
              </Link>
            </div>
            {error && <p className={styles.error}>{error}</p>}
          </form>

          {previewUrl && (
            <div className={styles.previewWrap}>
              <p className={styles.previewLabel}>Preview</p>
              <video className={styles.preview} controls src={previewUrl} />
            </div>
          )}
        </section>

        {result && (
          <section className={styles.results}>
            <div className={styles.resultsHeader}>
              <h2 className={styles.resultsTitle}>Detected Steps</h2>
            </div>

            <ol className={styles.stepList}>
              {result.steps?.map((step, index) => (
                <li key={`${step.title}-${index}`} className={styles.stepCard}>
                  <h3 className={styles.stepTitle}>
                    {index + 1}. {step.title}
                  </h3>
                  <p>
                    <strong>Intent:</strong> {step.intent || "N/A"}
                  </p>
                  <p>
                    <strong>UI action:</strong> {step.ui_action || "N/A"}
                  </p>
                  <p>
                    <strong>Target:</strong> {step.target || "N/A"}
                  </p>
                  <p>
                    <strong>Evidence:</strong> {step.evidence || "N/A"}
                  </p>
                  <p>
                    <strong>Time:</strong>{" "}
                    {step.start_timestamp || step.end_timestamp
                      ? `${step.start_timestamp || "?"}${step.end_timestamp ? ` → ${step.end_timestamp}` : ""}`
                      : typeof step.startMs === "number"
                        ? `${(step.startMs / 1000).toFixed(1)}s`
                        : "N/A"}
                  </p>
                  <p>
                    <strong>Confidence:</strong>{" "}
                    {typeof step.confidence === "number"
                      ? `${Math.round(step.confidence * 100)}%`
                      : "N/A"}
                  </p>
                  <p>
                    <strong>Page URL:</strong> {step.page_url || "N/A"}
                  </p>
                </li>
              ))}
            </ol>

            {result.rawText && (
              <details className={styles.rawDetails}>
                <summary>Raw model response</summary>
                <pre className={styles.rawText}>{result.rawText}</pre>
              </details>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

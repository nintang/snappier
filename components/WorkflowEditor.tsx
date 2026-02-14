"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Pencil,
  Save,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  Maximize,
  Sparkles,
  Plus,
  Info,
  Timer,
} from "lucide-react";
import "./workflow-editor.css";

const STEPS = [
  { label: "Navigate", desc: "Go to gmail.com" },
  { label: "Click", desc: "Click \u2018Compose\u2019 button" },
  { label: "Type", desc: "Type \u2018Invoice\u2019 in subject field" },
];

export default function WorkflowEditor() {
  const router = useRouter();
  const [title, setTitle] = useState("Invoice Automation");
  const [activeStep, setActiveStep] = useState(0);
  const [progress] = useState(35); // percentage

  return (
    <div className="wfe">
      {/* ── Header ── */}
      <header className="wfe-header">
        <div className="wfe-header-left">
          <button
            className="wfe-back-btn"
            aria-label="Go back"
            onClick={() => router.push("/dashboard")}
          >
            <ArrowLeft size={18} />
          </button>
          <div className="wfe-title-area">
            <input
              className="wfe-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-label="Workflow title"
            />
            <Pencil size={14} className="wfe-edit-icon" />
          </div>
        </div>

        <div className="wfe-header-right">
          <button className="wfe-save-btn">
            <Save size={14} />
            Save Draft
          </button>
          <button className="wfe-run-btn">
            <Play size={16} />
            Run Workflow
          </button>
        </div>
      </header>

      {/* ── Two‑column split ── */}
      <div className="wfe-columns">
        {/* ── Left: Recording ── */}
        <div className="wfe-left">
          <div className="wfe-left-label">
            <h2 className="wfe-left-title">Original Recording</h2>
            <div className="wfe-duration">
              <Timer size={12} />
              3:42
            </div>
          </div>

          <div className="wfe-player">
            <div className="wfe-play-ring">
              <div className="wfe-play-circle">
                <Play size={22} />
              </div>
            </div>
            <span className="wfe-player-label">Click to play recording</span>
          </div>

          <div className="wfe-progress">
            <div
              className="wfe-progress-fill"
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="wfe-controls">
            <div className="wfe-controls-left">
              <button className="wfe-ctrl-btn primary" aria-label="Play">
                <Play size={18} />
              </button>
              <button className="wfe-ctrl-btn" aria-label="Skip back">
                <SkipBack size={16} />
              </button>
              <button className="wfe-ctrl-btn" aria-label="Skip forward">
                <SkipForward size={16} />
              </button>
              <span className="wfe-time">1:24 / 3:42</span>
            </div>
            <div className="wfe-controls-right">
              <button className="wfe-ctrl-btn" aria-label="Volume">
                <Volume2 size={16} />
              </button>
              <button className="wfe-ctrl-btn" aria-label="Fullscreen">
                <Maximize size={16} />
              </button>
            </div>
          </div>
        </div>

        {/* ── Right: Workflow steps ── */}
        <div className="wfe-right">
          <div className="wfe-right-header">
            <h2 className="wfe-right-title">
              <Sparkles size={18} />
              AI Generated Workflow
            </h2>
            <span className="wfe-step-count">
              {STEPS.length} steps
            </span>
          </div>

          <div className="wfe-steps">
            {STEPS.map((step, i) => (
              <div
                key={i}
                className={`wfe-step${activeStep === i ? " active" : ""}`}
                onClick={() => setActiveStep(i)}
              >
                <span className="wfe-step-num">{i + 1}</span>
                <div className="wfe-step-content">
                  <span className="wfe-step-label">{step.label}</span>
                  <span className="wfe-step-desc">{step.desc}</span>
                </div>
                <button
                  className="wfe-step-edit"
                  aria-label={`Edit step ${i + 1}`}
                >
                  <Pencil size={16} />
                </button>
              </div>
            ))}

            <button className="wfe-add-step">
              <Plus size={16} />
              Add step
            </button>
          </div>

          <div className="wfe-bottom-info">
            <Info size={14} />
            <p>
              Steps are auto-generated from your recording. Edit any step to
              customize.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";

import type { StepData } from "./WorkflowStudio";
import styles from "./StepCard.module.css";

type StepCardProps = {
  step: StepData;
  index: number;
  isActive: boolean;
  onClick: () => void;
};

const KIND_STYLE: Record<string, string | undefined> = {
  Navigate: styles.kindNavigate,
  Click: styles.kindClick,
  Type: styles.kindType,
  Search: styles.kindSearch,
  Submit: styles.kindSubmit,
  "Switch Tab": styles.kindSwitchTab,
  "Open Link": styles.kindClick,
  "Open Menu": styles.kindClick,
  Action: styles.kindAction,
};

function renderDescription(description: string) {
  const parts = description.split(/("[^"]*"|'[^']*')/g);
  if (parts.length === 1) return <span>{description}</span>;

  return (
    <>
      {parts.map((part, i) => {
        if (
          (part.startsWith('"') && part.endsWith('"')) ||
          (part.startsWith("'") && part.endsWith("'"))
        ) {
          const inner = part.slice(1, -1);
          return (
            <span key={i} className={styles.dataChip}>
              {inner}
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

function normalizeSentence(text: string) {
  return text.trim().replace(/\.$/, "");
}

function extractPrimaryAndContext(step: StepData) {
  const base = normalizeSentence(step.description);

  // Pattern from AI description builder: `... at "context".`
  const match = base.match(/\s+at\s+["']([^"']+)["']$/i);
  if (match && match.index !== undefined) {
    return {
      primary: base.slice(0, match.index).trim(),
      context: match[1],
    };
  }

  if (step.pageUrl) {
    try {
      const parsed = new URL(step.pageUrl);
      const path = parsed.pathname === "/" ? "" : parsed.pathname;
      return {
        primary: base,
        context: `${parsed.hostname}${path}`,
      };
    } catch {
      return { primary: base, context: step.pageUrl };
    }
  }

  return { primary: base, context: null as string | null };
}

export function StepCard({ step, index, isActive, onClick }: StepCardProps) {
  const kindClass = KIND_STYLE[step.kind] || styles.kindAction;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const content = extractPrimaryAndContext(step);
  const hasAiDetails =
    step.source === "ai" &&
    Boolean(
      step.intent ||
      step.uiAction ||
        step.target ||
        step.evidence ||
        step.pageUrl
    );

  return (
    <div className={`${styles.card} ${isActive ? styles.cardActive : ""}`} onClick={onClick}>
      <div className={`${styles.number} ${isActive ? styles.numberActive : ""}`}>
        <span>{index + 1}</span>
      </div>
      <span className={`${styles.kindChip} ${kindClass}`}>{step.kind}</span>
      <div className={styles.info}>
        <div className={styles.desc}>{renderDescription(content.primary)}</div>
        {content.context && <div className={styles.contextLine}>{content.context}</div>}
        {hasAiDetails && detailsOpen && (
          <div className={styles.aiDetails} onClick={(e) => e.stopPropagation()}>
            {step.intent && (
              <p>
                <strong>Intent:</strong> {step.intent}
              </p>
            )}
            {step.uiAction && (
              <p>
                <strong>UI action:</strong> {step.uiAction}
              </p>
            )}
            {step.target && (
              <p>
                <strong>Target:</strong> {step.target}
              </p>
            )}
            {step.evidence && (
              <p>
                <strong>Evidence:</strong> {step.evidence}
              </p>
            )}
            {step.pageUrl && (
              <p>
                <strong>Page URL:</strong>{" "}
                <a href={step.pageUrl} target="_blank" rel="noreferrer">
                  {step.pageUrl}
                </a>
              </p>
            )}
          </div>
        )}
      </div>
      {hasAiDetails && (
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.actionBtn}
            title={detailsOpen ? "Hide details" : "Show details"}
            onClick={(e) => {
              e.stopPropagation();
              setDetailsOpen((prev) => !prev);
            }}
          >
            <ChevronDown
              size={16}
              className={`${styles.actionIcon} ${detailsOpen ? styles.detailsOpen : ""}`}
            />
          </button>
        </div>
      )}
    </div>
  );
}

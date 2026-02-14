"use client";

import { X, FileOutput, ToggleRight } from "lucide-react";
import type { StepData } from "./WorkflowStudio";
import styles from "./VariableDrawer.module.css";

type VariableDrawerProps = {
  activeStep?: StepData;
};

const MOCK_VARIABLES = [
  { name: "invoice_total", type: "number", example: "$1,240.00" },
  { name: "vendor_status", type: "string", example: "Active" },
  { name: "invoice_data", type: "object", example: "{...}" },
];

export function VariableDrawer({ activeStep }: VariableDrawerProps) {
  return (
    <div className={styles.drawer}>
      <div className={styles.header}>
        <span className={styles.title}>Variable Mapping</span>
        <button className={styles.closeBtn}>
          <X size={16} />
        </button>
      </div>

      <div className={styles.divider} />

      {activeStep && (
        <>
          <div className={styles.stepLabel}>
            <FileOutput size={14} color="var(--color-primary)" />
            <span>
              Step {activeStep.id.replace("s", "")} · {activeStep.kind}
            </span>
          </div>

          <span className={styles.sectionLabel}>OUTPUT VARIABLES</span>

          {MOCK_VARIABLES.map((v) => (
            <div key={v.name} className={styles.variable}>
              <span className={styles.varName}>{v.name}</span>
              <span className={styles.varType}>{v.type}</span>
              <span className={styles.varExample}>{v.example}</span>
            </div>
          ))}

          <div className={styles.divider} />

          <span className={styles.sectionLabel}>I/O MAPPING</span>

          <div className={styles.ioRow}>
            <span className={styles.ioFrom}>invoice_total</span>
            <span className={styles.ioArrow}>→</span>
            <span className={styles.ioTo}>Sheet.Column_D</span>
          </div>

          <div className={styles.toggleRow}>
            <span className={styles.toggleLabel}>Auto-map outputs to inputs</span>
            <ToggleRight size={20} color="var(--color-success-light)" />
          </div>
        </>
      )}
    </div>
  );
}

import type { GeneratedWorkflowModel } from "@/lib/workflow-model";
import { executeWorkflow } from "@/lib/workflow-executor";

export type ExecuteGeneratedWorkflowInput = {
  runId: string;
  processId: string;
  workflow: GeneratedWorkflowModel;
  entityId: string;
};

async function executeGeneratedWorkflowStep(input: ExecuteGeneratedWorkflowInput) {
  "use step";
  await executeWorkflow(input);
}

export async function executeGeneratedWorkflowRun(input: ExecuteGeneratedWorkflowInput) {
  "use workflow";
  await executeGeneratedWorkflowStep(input);
}

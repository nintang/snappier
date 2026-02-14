import type { Metadata } from "next";
import { WorkflowStudio } from "@/components/studio/WorkflowStudio";

export const metadata: Metadata = {
  title: "Workflow Studio",
};

type Props = {
  params: Promise<{ id: string }>;
};

export default async function StudioPage({ params }: Props) {
  const { id } = await params;
  return <WorkflowStudio workflowId={id} />;
}

import type { Metadata } from "next";
import { ConnectionGate } from "@/components/connect/ConnectionGate";

export const metadata: Metadata = {
  title: "Connect Tools — Workflow Studio",
};

type Props = {
  params: Promise<{ id: string }>;
};

export default async function ConnectionGatePage({ params }: Props) {
  const { id } = await params;
  return <ConnectionGate workflowId={id} />;
}

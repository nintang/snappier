import type { Metadata } from "next";
import { ConnectionGate } from "@/components/connect/ConnectionGate";

export const metadata: Metadata = {
  title: "Connections — Workflow Studio",
};

export default function ConnectionsPageRoute() {
  return <ConnectionGate workflowId="default" globalMode />;
}

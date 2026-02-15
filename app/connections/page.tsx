import type { Metadata } from "next";
import { ConnectionGate } from "@/components/connect/ConnectionGate";

export const metadata: Metadata = {
  title: "Connections — Snappier",
};

export default function ConnectionsPageRoute() {
  return <ConnectionGate workflowId="default" globalMode />;
}

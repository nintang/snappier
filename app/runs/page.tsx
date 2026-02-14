import type { Metadata } from "next";
import { RunsPage } from "@/components/runs/RunsPage";

export const metadata: Metadata = {
  title: "Run History — Workflow Studio",
};

export default function RunsPageRoute() {
  return <RunsPage />;
}

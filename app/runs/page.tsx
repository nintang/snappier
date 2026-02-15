import type { Metadata } from "next";
import { RunsPage } from "@/components/runs/RunsPage";

export const metadata: Metadata = {
  title: "Workflow History — Snappier",
};

export default function RunsPageRoute() {
  return <RunsPage />;
}

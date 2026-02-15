import type { Metadata } from "next";
import { Suspense } from "react";
import { Dashboard } from "@/components/dashboard/Dashboard";

export const metadata: Metadata = {
  title: "Start — Workflow Studio",
};

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 24 }}>
          Loading...
        </main>
      }
    >
      <Dashboard />
    </Suspense>
  );
}

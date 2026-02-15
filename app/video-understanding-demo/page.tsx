import type { Metadata } from "next";
import { VideoUnderstandingDemo } from "@/components/demo/VideoUnderstandingDemo";

export const metadata: Metadata = {
  title: "Video Understanding Demo — Snappier",
};

export default function VideoUnderstandingDemoPage() {
  return <VideoUnderstandingDemo />;
}

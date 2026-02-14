import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Process Demo",
  description: "Chrome extension and Next.js integration demo",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

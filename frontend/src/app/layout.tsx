import type { Metadata } from "next";
import { GoogleTagManager } from "@next/third-parties/google";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SIET Studio | Document Workspace",
  description: "A template-aware document editor for SIET academic documents.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <GoogleTagManager gtmId="GTM-NVPT68QS" />
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}

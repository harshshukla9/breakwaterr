import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { Shell } from "@/components/Shell";
import "@/styles/breakwater.css";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Breakwater · Stocks on autopilot, guarded through the weekend",
  description:
    "Breakwater buys tokenized US stocks on your schedule, lends against them, and trims the loan before the market closes. On-chain circuits approve every move.",
  icons: { icon: "/favicon.svg" },
  openGraph: {
    title: "Breakwater · Stocks on autopilot, guarded through the weekend",
    description: "Scheduled xStocks buys, cash out without selling, and a weekend trim approved by on-chain circuits.",
  },
};

export const viewport: Viewport = { themeColor: "#07090B", colorScheme: "dark light" };

// Runs before the first paint, so a saved light theme never flashes dark (static export, no cookies).
// ThemeToggle writes the same key.
const THEME_SCRIPT = `(function(){try{if(localStorage.getItem("bw-theme")==="light")document.documentElement.classList.add("lt")}catch(e){}})()`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`bw a-teal ${geist.variable} ${geistMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}

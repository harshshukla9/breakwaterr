import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { Shell } from "@/components/Shell";
import "./globals.css";

const manrope = localFont({
  src: "../../node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2",
  variable: "--font-manrope",
  display: "swap",
  weight: "200 800",
});

export const metadata: Metadata = {
  title: "Breakwater — circuit-guarded xStocks autopilot",
  description:
    "Set a USDC amount, a basket of xStocks and a cadence once. Idle cash earns vault yield, and on-chain guard circuits approve every buy, borrow and trim.",
  icons: { icon: "/favicon.svg" },
  openGraph: {
    title: "Breakwater — Your xStocks. Guarded autopilot.",
    description: "DCA into xStocks with vault yield and on-chain weekend risk controls.",
    images: [{ url: "/videos/treasury-harbor-poster.jpg", width: 1280, height: 720, alt: "Breakwater harbor" }],
  },
};

export const viewport: Viewport = { themeColor: "#E5F7FA", colorScheme: "light" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={manrope.variable}>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}

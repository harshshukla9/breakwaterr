import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Shell } from "@/components/Shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "Breakwater: circuit-guarded stock autopilot on X Layer",
  description:
    "Set a USDC amount, a basket of xStocks and a cadence once. Idle cash earns vault yield, and TapeOut circuits guard every buy, borrow and trim.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}

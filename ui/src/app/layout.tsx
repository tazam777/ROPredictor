import "./globals.css";
import type { ReactNode } from "react";

export const metadata = {
  title: "ROPredictor",
  description: "Excel-backed deterministic membrane lookup",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

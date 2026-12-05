import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Metro All in One — Smart Last-Mile Mobility & Station Safety for Pune Metro",
  description:
    "Door-to-door Pune Metro journey planner, live PMPML buses, fair shared auto pooling, 500 m peer parking, Station Control, platform safety & exit-gate counter.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-neutral-950 antialiased">
        {children}
      </body>
    </html>
  );
}

import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AdPixel } from "@/components/AdPixel";
import { FilePreparer } from "@/components/FilePreparer";
import { UpdateNotice } from "@/components/UpdateNotice";
import "@/templates/post.css";
import "@/templates/ad.css";

export const metadata: Metadata = {
  title: "Buzzbite",
  description: "Your social media. Taken care of.",
  icons: { icon: "/icon.png", apple: "/apple-icon.png" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          crossOrigin="anonymous"
          href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,700;12..96,800&family=Inter:wght@400;500;600;700&family=Poppins:wght@400;500;600;700&family=Caveat:wght@600;700&display=swap"
        />
      </head>
      <body>{children}<FilePreparer /><UpdateNotice /><AdPixel /></body>
    </html>
  );
}

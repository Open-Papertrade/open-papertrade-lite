import type { Metadata, Viewport } from "next";
import { Archivo, DM_Mono } from "next/font/google";
import { PortfolioProvider } from "@/context/PortfolioContext";
import { AuthProvider } from "@/context/AuthContext";
import { ToastProvider } from "@/components/Toast";
import { APP_CONFIG } from "@/config/app";
import "./globals.css";

// Archivo carries every word and figure (its width axis sets page titles at 112.5);
// DM Mono is kept for the OPEN PAPERTRADE wordmark only. Both are self-hosted at build time.
const archivo = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-archivo",
  display: "swap",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: "500",
  variable: "--font-dm-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: `Open Papertrade - Trading Dashboard`,
  description: APP_CONFIG.tagline,
};

// Android colours the browser's bars with this (the page's dark ground), as the app does.
export const viewport: Viewport = {
  themeColor: "#100e0c",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`h-full ${archivo.variable} ${dmMono.variable}`}>
      <body className="h-full antialiased">
        <AuthProvider>
          <ToastProvider>
            <PortfolioProvider>{children}</PortfolioProvider>
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}

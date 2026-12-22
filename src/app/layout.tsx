import type { Metadata, Viewport } from "next";
import { Archivo, DM_Mono } from "next/font/google";
import { PortfolioProvider } from "@/context/PortfolioContext";
import { AuthProvider } from "@/context/AuthContext";
import { ToastProvider } from "@/components/Toast";
import BootScreen from "@/components/BootScreen";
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

// Paints in the theme this device last used (PortfolioContext stores it) before anything shows, so a
// light-mode account doesn't open dark and flip once its settings load.
const THEME_SCRIPT =
  "try{var t=localStorage.getItem('theme');" +
  "if(t==='LIGHT'||(t==='AUTO'&&!matchMedia('(prefers-color-scheme: dark)').matches))" +
  "document.documentElement.classList.add('light')}catch(e){}";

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
    // The theme script adds "light" before React loads; React leaves the class alone.
    <html lang="en" className={`h-full ${archivo.variable} ${dmMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="h-full antialiased">
        <AuthProvider>
          <ToastProvider>
            <PortfolioProvider>
              {children}
              <BootScreen />
            </PortfolioProvider>
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}

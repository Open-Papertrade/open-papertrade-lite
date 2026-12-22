import type { MetadataRoute } from "next";
import { APP_CONFIG } from "@/config/app";

// The web app manifest (/manifest.webmanifest): lets phones install the site from
// the browser, with the same name, colours and icon as the Android app.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Open Papertrade Lite",
    short_name: "Papertrade",
    description: APP_CONFIG.tagline,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#100e0c",
    theme_color: "#100e0c",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

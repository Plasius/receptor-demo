import type { MetadataRoute } from "next";
import { hu } from "@/lib/hu";

/**
 * Installable phone app ("Add to Home Screen" on the iPhone): opens full
 * screen on the screens-first page /telefon. Push notifications need it
 * installed (iOS 16.4+); see public/sw.js and src/server/push/.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: hu.app.name,
    short_name: hu.app.name,
    description: hu.app.tagline,
    lang: "hu",
    start_url: "/telefon",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#111827",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

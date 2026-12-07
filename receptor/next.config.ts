import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/**
 * Security headers on every response (pages, API, player API).
 *
 * script-src keeps 'unsafe-inline' because the App Router streams inline
 * bootstrap scripts; nonce-based CSP would force every page to render
 * dynamically through the proxy. Everything else is locked to our own origin:
 * no foreign scripts, no framing (clickjacking), no plugins, forms post only
 * to us. Map tiles are the one external image source.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.tile.openstreetmap.org",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
];

const nextConfig: NextConfig = {
  // Don't advertise the framework (X-Powered-By: Next.js).
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The push service worker must never be served stale (PWA guide).
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
  // ffprobe-static exports the path to its bundled binary as a value computed
  // from __dirname. Next rewrites __dirname when it bundles server code, so the
  // path came out as "/ROOT/node_modules/ffprobe-static/..." and every spawn
  // failed with ENOENT — breaking both the media upload and the creative check,
  // while a plain `node -e` resolved the same path correctly. Keeping the
  // package external makes Next require() it at runtime, so __dirname is real.
  // better-sqlite3 and its Prisma adapter load a native .node file: Webpack (the production
  // builder since 2026-12-07) must leave them to Node, or every DB call fails with
  // "Could not locate the bindings file".
  serverExternalPackages: ["ffprobe-static", "pptxgenjs", "better-sqlite3", "@prisma/adapter-better-sqlite3"],
  experimental: {
    serverActions: {
      // Next buffers a Server Action body before any auth check runs, so this
      // limit is what an anonymous request can make the server hold. The
      // largest action uploads are the signed order and the extraction source
      // (20 MB each, plus multipart overhead). Creatives (up to 200 MB) go
      // through POST /api/media/upload, which checks the session first.
      bodySizeLimit: "21mb",
    },
  },
};

export default nextConfig;

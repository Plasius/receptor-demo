import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // ffprobe-static exports the path to its bundled binary as a value computed
  // from __dirname. Next rewrites __dirname when it bundles server code, so the
  // path came out as "/ROOT/node_modules/ffprobe-static/..." and every spawn
  // failed with ENOENT — breaking both the media upload and the creative check,
  // while a plain `node -e` resolved the same path correctly. Keeping the
  // package external makes Next require() it at runtime, so __dirname is real.
  serverExternalPackages: ["ffprobe-static"],
  experimental: {
    serverActions: {
      // Next defaults Server Action bodies to 1 MB, which silently blocks every
      // real advertising creative: a 10-second 4K portrait H.264 clip is tens of
      // megabytes, so only tiny stills ever got through the media upload form.
      // Kept slightly above uploadMediaAction's own 200 MB check so the app's
      // error message is what an operator sees, not a framework-level failure —
      // multipart boundaries and part headers add a little to the raw body.
      //
      // Note: the action buffers the whole file in memory to hash and probe it,
      // so this limit is also the per-upload memory ceiling on the VPS.
      bodySizeLimit: "210mb",
    },
  },
};

export default nextConfig;

import type { NextConfig } from "next";

// This app lives in apps/desktop of a repo that also holds the website. Pin
// file tracing to this folder so the standalone server keeps its layout
// (.next/standalone/server.js) even if a lockfile ever appears higher up.
// (Next compiles this file to CommonJS, so __dirname is this folder.)
const appRoot = __dirname;

const nextConfig: NextConfig = {
  // Hide the floating Next.js "N" dev badge: in dev it sat next to Mini Me in
  // his transparent window and in the corner of the main window.
  devIndicators: false,
  output: "standalone",
  outputFileTracingRoot: appRoot,
  // Keep heavy native deps out of the SSR bundle. transformers.js drags in
  // onnxruntime-node + sharp which can't run in the edge runtime and bloat
  // the standalone Next server. lib/localStt.ts is "use client" and imports
  // them dynamically, so externalizing here is purely defensive.
  serverExternalPackages: [
    "@huggingface/transformers",
    "onnxruntime-node",
    "sharp",
    // sqlite-vec's ESM build uses `import.meta.resolve`, which Next.js's
    // bundler turns into `{}.resolve()` (TypeError at runtime). Keeping it
    // (and its peer better-sqlite3) external lets Node load them natively.
    "sqlite-vec",
    "better-sqlite3",
    // pdf.js loads its worker from a file beside it, which bundling would lose.
    "pdf-parse",
  ],
  // Files the standalone server needs that tracing can't see: sqlite-vec picks
  // its native half by platform at run time, and pdf.js names its worker and
  // character tables in strings. Without them code search and PDFs fail once Marven is installed.
  outputFileTracingIncludes: {
    "/api/index/**": ["./node_modules/sqlite-vec-*/**"],
    "/api/chat/parse-document": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs", "./node_modules/pdfjs-dist/cmaps/**"],
  },
  // And ones it never loads. Marven doesn't use next/image (sharp), Prettier and
  // transformers.js run in the page, and @napi-rs/canvas only draws PDF pages.
  outputFileTracingExcludes: {
    "*": [
      "sharp", "@img", "typescript", "prettier", "@huggingface", "onnxruntime-node", "onnxruntime-common",
      "@napi-rs/canvas", "@napi-rs/canvas-*", "better-sqlite3/deps", "better-sqlite3/src",
    ].map((name) => `./node_modules/${name}/**`),
  },
  experimental: {
    // The server runs in Electron's main process: load each API route when it is
    // first used instead of all of them while the app is opening.
    preloadEntriesOnStart: false,
    // Installed, the server sits inside the signed app, where a file written at
    // run time breaks the signature.
    isrFlushToDisk: false,
  },
};

export default nextConfig;

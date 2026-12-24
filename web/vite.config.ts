import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  // CodeMirror writes its theme into <style> elements.
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data:",
  "connect-src 'self' https://raw.githubusercontent.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** Only in builds: the dev server needs inline scripts for hot reloading. */
const csp: Plugin = {
  name: "csp",
  apply: "build",
  transformIndexHtml: () => [
    { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: POLICY }, injectTo: "head-prepend" },
  ],
};

/** Writes the service worker with the list of files this build produced. */
const offline: Plugin = {
  name: "offline",
  apply: "build",
  closeBundle() {
    const files = ["./", "favicon.svg", "manifest.webmanifest", ...readdirSync("dist/assets").sort().map((f) => `assets/${f}`)];
    const version = createHash("sha256").update(files.join()).update(readFileSync("dist/index.html")).digest("hex").slice(0, 12);
    const code = readFileSync("src/sw.js", "utf8").replace("__VERSION__", version).replace("__FILES__", JSON.stringify(files));
    writeFileSync("dist/sw.js", code);
  },
};

export default defineConfig({
  // Relative, so the same build works on GitHub Pages, a sub-path or a file server.
  base: "./",
  plugins: [react(), csp, offline],
  server: { fs: { allow: [".."] } },
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 900 },
  test: { include: ["src/**/*.test.ts"] },
});

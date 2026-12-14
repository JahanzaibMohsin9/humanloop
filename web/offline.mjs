// Build an independently saveable HTML document. No CDN or service worker.
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { writeFileSync } from "node:fs";
const [{ output }] = await build({
  configFile: false,
  plugins: [react()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    lib: { entry: "src/offline.tsx", name: "HumanLoopJudge", formats: ["iife"] },
    cssCodeSplit: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const css = output
  .filter((x) => x.fileName.endsWith(".css"))
  .map((x) => x.source)
  .join("\n");
const js = output.find((x) => x.type === "chunk").code;
if (!css || !js || /url\((?!['"]?data:)/.test(css)) throw Error("Offline assets are incomplete");
writeFileSync(
  "dist/judge-offline.html",
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:"><title>HumanLoop · Offline Judge Mode</title><style>${css}</style></head><body><div id="root"></div><script>${js.replace(/<\/script/gi, "<\\/script")}</script></body></html>`,
);

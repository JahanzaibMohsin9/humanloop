import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";

// The commit shown in the page footer. Docker builds have no .git, so deploy passes GIT_COMMIT.
function commit(): string {
  if (process.env.GIT_COMMIT) return process.env.GIT_COMMIT.slice(0, 7);
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "dev";
  }
}

// In dev, /api goes to the local coordinator, or to HL_API (for example the hosted one).
export default defineConfig({
  plugins: [react()],
  define: { __COMMIT__: JSON.stringify(commit()) },
  server: { port: 5173, proxy: { "/api": { target: process.env.HL_API ?? "http://127.0.0.1:8787", changeOrigin: true } } },
  build: { outDir: "dist", sourcemap: true },
});

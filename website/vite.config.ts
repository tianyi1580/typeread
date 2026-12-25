import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function thirdPartyNoticesDevPlugin(): Plugin {
  return {
    name: "typeread-dev-notices",
    configureServer(server) {
      server.middlewares.use("/THIRD-PARTY-NOTICES.txt", (_req, res) => {
        const distPath = resolve(__dirname, "dist/THIRD-PARTY-NOTICES.txt");
        if (existsSync(distPath)) {
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end(readFileSync(distPath, "utf8"));
          return;
        }
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end("Third-party notices are generated during production build (npm run build).\n");
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), thirdPartyNoticesDevPlugin()],
  base: "./",
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});

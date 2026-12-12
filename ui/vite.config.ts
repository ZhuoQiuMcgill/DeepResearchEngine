import { defineConfig, loadEnv } from "vite";
import { plannerPlugin } from "./server/planner";
import { officialEnginePlugin } from "./server/officialEngine";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
const engineRoot = fileURLToPath(new URL("..", import.meta.url));
export default defineConfig(({ mode }) => {
  const engineEnv = loadEnv(mode, engineRoot, [
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
  ]);
  const deepseekEnv = loadEnv(mode, engineRoot, "DEEPSEEK_API_KEY");
  return {
    plugins: [
      react(),
      plannerPlugin(
        {
          ...loadEnv(mode, ".", "PLANNER_"),
          ...engineEnv,
          ...deepseekEnv,
        },
        join(engineRoot, "local", "canvas-api-accounts.json"),
      ),
      officialEnginePlugin(engineRoot, engineEnv),
    ],
    server: { host: "127.0.0.1", port: 5178, strictPort: true },
    preview: { host: "127.0.0.1", port: 5178, strictPort: true },
  };
});

#!/usr/bin/env node
// Stable process entry point for Windows shortcuts and future executable wrappers.
import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const ui = join(root, "ui");
let server;
let child;
let stopping = false;
let stage = "Read startup options; use --help for usage.";

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  if (child?.pid) {
    if (process.platform === "win32") {
      await new Promise((resolve) => {
        const killer = spawn(
          "taskkill",
          ["/pid", String(child.pid), "/t", "/f"],
          { windowsHide: true, stdio: "ignore" },
        );
        killer.once("error", resolve);
        killer.once("exit", resolve);
      });
    } else child.kill("SIGTERM");
  }
  if (server) await server.httpServer.closeAllConnections?.();
  if (server) await new Promise((resolve) => server.httpServer.close(resolve));
}
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());

function options(args) {
  let port = 5178;
  let open = true;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--no-open") open = false;
    else if (args[index] === "--port") {
      const value = args[++index];
      if (
        !value ||
        !/^\d+$/.test(value) ||
        Number(value) < 1024 ||
        Number(value) > 65535
      )
        throw new Error("options");
      port = Number(value);
    } else throw new Error("options");
  }
  return { port, open };
}

async function runNode(script, args, cwd) {
  if (stopping) throw new Error("stopping");
  await new Promise((resolve, reject) => {
    const current = spawn(process.execPath, [script, ...args], {
      cwd,
      stdio: "inherit",
      windowsHide: true,
    });
    child = current;
    current.once("error", reject);
    current.once("exit", (code) => {
      if (child === current) child = undefined;
      if (code === 0 && !stopping) resolve();
      else reject(new Error("command"));
    });
  });
}

async function ensureDependencies(folder) {
  const manifest = JSON.parse(
    await readFile(join(folder, "package.json"), "utf8"),
  );
  const packages = Object.keys({
    ...manifest.dependencies,
    ...manifest.devDependencies,
  });
  if (
    packages.every((name) =>
      existsSync(join(folder, "node_modules", name, "package.json")),
    )
  )
    return false;
  stage =
    "Dependency installation failed. Check your internet connection and run npm ci in the project folder and in ui, then retry.";
  const npm = [
    join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    join(
      dirname(process.execPath),
      "..",
      "lib",
      "node_modules",
      "npm",
      "bin",
      "npm-cli.js",
    ),
    process.env.npm_execpath,
    ...(process.env.PATH || "").split(delimiter).flatMap((folder) => {
      if (process.platform === "win32")
        return [join(folder, "node_modules", "npm", "bin", "npm-cli.js")];
      const executable = join(folder, "npm");
      try {
        return [realpathSync(executable)];
      } catch {
        return [];
      }
    }),
  ].find((candidate) => candidate && existsSync(candidate));
  if (!npm) {
    stage =
      "npm was not found. Install Node.js 22 or newer with npm, or run npm ci manually in the project folder and in ui.";
    throw new Error("npm");
  }
  console.log(
    `Installing dependencies in ${folder === root ? "project" : "ui"} (first start may take several minutes)...`,
  );
  await runNode(npm, ["ci"], folder);
  return true;
}

async function newerThan(path, timestamp) {
  if (!existsSync(path)) return false;
  const entry = await stat(path);
  if (entry.isDirectory()) {
    for (const name of await readdir(path))
      if (await newerThan(join(path, name), timestamp)) return true;
    return false;
  }
  return entry.mtimeMs > timestamp;
}

function openBrowser(url) {
  const [command, args] =
    process.platform === "win32"
      ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  const browser = spawn(command, args, {
    stdio: "ignore",
    detached: true,
    windowsHide: true,
  });
  browser.once("error", () => console.log(`Open ${url} in your browser.`));
  browser.unref();
}

async function main() {
  if (process.argv.includes("--help")) {
    console.log(
      "Research Studio: node scripts/start-studio.mjs [--no-open] [--port 5178]\nWindows: double-click Start-Research-Studio.cmd. Press Ctrl+C to stop.",
    );
    return;
  }
  const { port, open } = options(process.argv.slice(2));
  stage =
    "Research Studio requires Node.js 22 or newer. Install Node.js with npm and retry.";
  if (Number(process.versions.node.split(".")[0]) < 22) throw new Error("node");
  const rootInstalled = await ensureDependencies(root);
  const uiInstalled = await ensureDependencies(ui);
  const index = join(ui, "dist", "index.html");
  const built = existsSync(index) ? (await stat(index)).mtimeMs : 0;
  let rebuild = rootInstalled || uiInstalled || !built;
  for (const path of [
    "src",
    "server",
    "index.html",
    "vite.config.ts",
    "tsconfig.json",
    "package.json",
    "package-lock.json",
  ]) {
    rebuild ||= await newerThan(join(ui, path), built);
  }
  if (rebuild) {
    stage =
      "UI build failed. Run npm --prefix ui run build to see and fix the reported errors, then retry.";
    console.log("Building Research Studio...");
    await runNode(
      join(ui, "node_modules", "typescript", "bin", "tsc"),
      ["-b"],
      ui,
    );
    await runNode(
      join(ui, "node_modules", "vite", "bin", "vite.js"),
      ["build"],
      ui,
    );
  }
  if (stopping) return;
  stage = `Could not start Research Studio on 127.0.0.1:${port}. Close another instance or use --port with a free port; check the Vite configuration if the port is free.`;
  const { preview } = await import(
    pathToFileURL(join(ui, "node_modules", "vite", "dist", "node", "index.js"))
      .href
  );
  // Vite resolves env files relative to cwd; keep behavior identical to npm --prefix ui.
  process.chdir(ui);
  server = await preview({
    root: ui,
    configFile: join(ui, "vite.config.ts"),
    preview: { host: "127.0.0.1", port, strictPort: true, open: false },
  });
  if (stopping) {
    await new Promise((resolve) => server.httpServer.close(resolve));
    return;
  }
  const url = `http://127.0.0.1:${port}/`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10000),
    redirect: "error",
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error("readiness");
  console.log(`Research Studio is ready: ${url}\nPress Ctrl+C to stop.`);
  if (open) openBrowser(url);
}

main().catch(async () => {
  if (!stopping) console.error(`\n${stage}`);
  await stop(stopping ? 0 : 1);
});

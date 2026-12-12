import { isOutputLimit } from "../outputLimit";
import { blockedQuestion } from "../studioGuardrails";
import { redactSensitive } from "../../src/core/sensitive";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { IncomingMessage } from "node:http";
import type { Connect, Plugin } from "vite";

const profiles = ["haiku", "luna"] as const;
const keyForProfile = {
  haiku: "ANTHROPIC_API_KEY",
  luna: "OPENAI_API_KEY",
} as const;
const maxJobMs = 20 * 60_000;
const maxFilesBytes = 12 * 1024 * 1024;
const runIdPattern = /^[\w-]{1,180}$/;
const loopbackHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;
const frame = "ENGINE_JOB_RESULT ";
const recordNames = [
  "summary.json",
  "config.json",
  "question.txt",
  "events.jsonl",
  "report.md",
  "synthesis.json",
];
type Profile = (typeof profiles)[number];
type JobRequest = {
  kind: "research";
  question: string;
  strategy: "ebd" | "baseline";
  profile: Profile;
  researchers: number;
  maxOutputTokens?: number;
};
type Job = {
  id: string;
  kind: JobRequest["kind"];
  status: "running" | "complete" | "error";
  result?: unknown;
  error?: string;
  runId?: string;
  startedAt: string;
  updatedAt: string;
  cancelled?: boolean;
};

function isProfile(value: unknown): value is Profile {
  return value === "haiku" || value === "luna";
}

async function readJson(req: IncomingMessage) {
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > 40_000) throw new Error("Job request is too large.");
    chunks.push(buffer);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected a job object.");
  return value as Record<string, unknown>;
}

function validate(
  value: Record<string, unknown>,
  liveProfiles: readonly Profile[],
): JobRequest {
  const profile = value.profile;
  const { question, researchers, strategy } = value;
  if (
    value.kind !== "research" ||
    (strategy !== "ebd" && strategy !== "baseline")
  )
    throw new Error("Choose EBD or Baseline research.");
  if (!isProfile(profile) || !liveProfiles.includes(profile))
    throw new Error(
      "Configure the selected model profile on the engine server.",
    );
  if (
    typeof question !== "string" ||
    !question.trim() ||
    question.length > 6000
  )
    throw new Error("Enter a question of 1–6000 characters.");
  const blocked = blockedQuestion(question);
  if (blocked) throw new Error(blocked);
  if (
    typeof researchers !== "number" ||
    !Number.isInteger(researchers) ||
    researchers < 1 ||
    researchers > 12
  ) {
    throw new Error("Choose a researcher budget between 1 and 12.");
  }
  if (value.maxOutputTokens !== undefined && !isOutputLimit(value.maxOutputTokens))
    throw new Error("Choose an output limit between 1024 and 64000 tokens.");
  return { kind: "research", question, researchers, strategy, profile,
    ...(value.maxOutputTokens !== undefined ? { maxOutputTokens: value.maxOutputTokens as number } : {}),
  };
}

// Redact string values after parsing, so masking cannot break JSON syntax or
// alter record identifiers. Include the field name for structured credentials.
function redactField(key: string, value: unknown, redact: (text: string) => string): unknown {
  if (typeof value !== "string" || /^(?:id|runId|briefId)$/.test(key)) return value;
  const context = `${key}=${value}`;
  const masked = redactSensitive(context);
  return redact(masked === context ? value : masked.slice(key.length + 1));
}

async function recordFiles(
  root: string,
  runId: string,
  redact: (text: string) => string,
) {
  const folder = join(root, "local", "ui-runs", runId);
  const names = [...recordNames];
  try {
    for (const entry of await readdir(join(folder, "results"), {
      withFileTypes: true,
    })) {
      if (entry.isFile() && /^r\d+-b\d+\.(json|md)$/.test(entry.name))
        names.push(`results/${entry.name}`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  let total = 0;
  const files: { name: string; relativePath: string; text: string }[] = [];
  for (const name of names) {
    const path = join(folder, name);
    try {
      const info = await stat(path);
      if (!info.isFile() || (total += info.size) > maxFilesBytes) {
        throw new Error(
          "This record is too large to open in the browser. Open its folder from Engine Run Review.",
        );
      }
      let content = await readFile(path, "utf8");
      const sanitize = (key: string, value: unknown) => {
        if (key === "guardrails" || key === "diagnostics") return undefined;
        if (key === "error" || key === "failure")
          return value
            ? "The engine reported a failure. Inspect the local run folder for diagnostics."
            : value;
        return redactField(key, value, redact);
      };
      if (name.endsWith(".json")) {
        // Files are written while this endpoint is being polled. Retry an
        // interrupted JSON write on the next poll instead of exposing it.
        try {
          content = JSON.stringify(JSON.parse(content), sanitize);
        } catch {
          continue;
        }
      } else if (name === "events.jsonl") {
        content = content
          .split(/\r?\n/)
          .flatMap((line) => {
            try {
              return [JSON.stringify(JSON.parse(line), sanitize)];
            } catch {
              return [];
            }
          })
          .join("\n");
      } else if (
        name.startsWith("results/") &&
        content.startsWith("(failed:")
      ) {
        content =
          "The researcher did not finish. Inspect the local run folder for diagnostics.";
      } else {
        content = redact(content);
      }
      files.push({
        name: name.split("/").at(-1)!,
        relativePath: `${runId}/${name}`,
        text: content,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  if (
    !files.some(
      (item) => item.name === "summary.json" || item.name === "config.json",
    )
  )
    throw new Error("The engine did not create a readable run record.");
  return files;
}

export function officialEnginePlugin(
  root: string,
  providerEnv: Record<string, string>,
): Plugin {
  const jobs = new Map<string, Job>();
  const liveProfiles = profiles.filter((profile) =>
    Boolean(providerEnv[keyForProfile[profile]]?.trim()),
  );
  let active = false;
  let activeChild: ChildProcess | undefined;
  const entry = join(root, "src", "cli", "ui-job.ts");
  const secrets = Object.entries({ ...process.env, ...providerEnv })
    .filter(
      ([key, value]) =>
        /key|token|secret|password/i.test(key) &&
        typeof value === "string" &&
        value.length >= 8,
    )
    .map(([, value]) => value!);
  const redact = (text: string) =>
    redactSensitive(secrets
      .reduce((value, secret) => value.replaceAll(secret, "[redacted]"), text)
      .replace(/\b(?:sk|sess|key|token)-[A-Za-z0-9_-]{12,}\b/g, "[redacted]")
      .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[redacted]"));
  const children = new Map<string, ChildProcess>();

  function start(input: JobRequest): Job {
    if (jobs.size >= 12) {
      const oldest = jobs.keys().next().value;
      if (oldest) jobs.delete(oldest);
    }
    const now = new Date().toISOString();
    const job: Job = {
      id: randomUUID(),
      kind: input.kind,
      status: "running",
      startedAt: now,
      updatedAt: now,
    };
    jobs.set(job.id, job);
    active = true;
    const child = spawn(process.execPath, ["--import", "tsx", entry], {
      cwd: root,
      env: { ...process.env, ...providerEnv },
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    activeChild = child;
    children.set(job.id, child);
    const buffers: Buffer[] = [];
    let bytes = 0;
    let failure: string | undefined;
    let settled = false;
    let pending = "";
    const timer = setTimeout(() => {
      failure = "The job exceeded the 20-minute limit.";
      child.kill();
    }, maxJobMs);
    function finish(error?: string) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      active = false;
      activeChild = undefined;
      children.delete(job.id);
      job.status = error ? "error" : "complete";
      job.updatedAt = new Date().toISOString();
      if (error) job.error = error;
    }
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 2_000_000) {
        failure = "The engine returned a result that was too large.";
        child.kill();
        return;
      }
      buffers.push(chunk);
      pending += chunk.toString("utf8");
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("ENGINE_JOB_STARTED ")) continue;
        try {
          const ready = JSON.parse(line.slice("ENGINE_JOB_STARTED ".length));
          if (
            typeof ready.runId === "string" &&
            runIdPattern.test(ready.runId)
          ) {
            job.runId = ready.runId;
            job.updatedAt = new Date().toISOString();
          }
        } catch {
          /* Only complete framed messages are accepted. */
        }
      }
    });
    child.stdin.on("error", () => {});
    child.on("error", () =>
      finish(
        "Could not start the engine. Install the root project dependencies.",
      ),
    );
    child.on("close", (code) => {
      if (settled) return;
      if (code !== 0 || failure) {
        finish(
          failure ??
            (job.cancelled ? "Research stopped." : undefined) ??
            "The engine job failed. Check the model configuration and the local run files.",
        );
        return;
      }
      try {
        const line = Buffer.concat(buffers)
          .toString("utf8")
          .split(/\r?\n/)
          .findLast((line) => line.startsWith(frame));
        const result = JSON.parse(line?.slice(frame.length) ?? "");
        if (
          typeof result?.runId !== "string" ||
          !runIdPattern.test(result.runId)
        )
          throw new Error();
        job.runId = result.runId;
        job.result = JSON.parse(JSON.stringify(
          { runId: job.runId, runStatus: result.status },
          (key, value) => redactField(key, value, redact),
        ));
        finish(job.cancelled ? "Research stopped." : undefined);
      } catch {
        finish("The engine did not return a readable result.");
      }
    });
    child.stdin.end(JSON.stringify(input));
    return job;
  }

  const middleware: Connect.NextHandleFunction = async (req, res, next) => {
    const path = req.url?.split("?")[0];
    if (path !== "/api/engine" && !path?.startsWith("/api/engine/"))
      return next();
    const send = (status: number, data: unknown) => {
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify(data));
    };
    if (
      !loopbackHost.test(req.headers.host ?? "") ||
      !/^(?:127\.0\.0\.1|::ffff:127\.0\.0\.1|::1)$/.test(
        req.socket.remoteAddress ?? "",
      ) ||
      (req.headers.origin &&
        req.headers.origin !== `http://${req.headers.host}`)
    ) {
      return send(403, { error: "Origin not allowed." });
    }
    if (req.method === "GET" && path === "/api/engine") {
      return send(200, { profiles, liveProfiles });
    }
    if (req.method === "POST" && path === "/api/engine/jobs") {
      if (
        !/^application\/json(?:;|$)/i.test(
          String(req.headers["content-type"] ?? ""),
        )
      ) {
        return send(415, { error: "Expected a JSON job request." });
      }
      if (active)
        return send(409, { error: "An engine job is already running." });
      try {
        const input = validate(await readJson(req), liveProfiles);
        if (active)
          return send(409, { error: "An engine job is already running." });
        return send(202, start(input));
      } catch (error) {
        return send(400, {
          error:
            error instanceof SyntaxError
              ? "Expected a valid JSON job request."
              : (error as Error).message,
        });
      }
    }
    const match = path?.match(/^\/api\/engine\/jobs\/([a-f\d-]+)(\/files)?$/);
    const job = match ? jobs.get(match[1]) : undefined;
    if (!job) return send(404, { error: "Engine job not found." });
    if (req.method === "DELETE" && !match?.[2]) {
      if (job.status === "running") {
        job.cancelled = true;
        job.error = "Research stopped.";
        children.get(job.id)?.kill();
      }
      return send(202, job);
    }
    if (req.method !== "GET")
      return send(405, { error: "Method not allowed." });
    if (!match?.[2]) return send(200, job);
    if (!job.runId) return send(409, { error: "The run record is not ready." });
    try {
      return send(200, { files: await recordFiles(root, job.runId, redact) });
    } catch {
      return send(409, {
        error:
          "Could not load the run in the browser. Open its folder under local/ui-runs.",
      });
    }
  };
  return {
    name: "official-engine",
    configureServer(server) {
      server.middlewares.use(middleware);
      server.httpServer?.once("close", () => activeChild?.kill());
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
      server.httpServer.once("close", () => activeChild?.kill());
    },
  };
}

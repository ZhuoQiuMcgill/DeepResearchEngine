// From the repository root: node --import tsx ui/scripts/benchmark-local.mjs q1 ebd
// Explicit live test. Uses local inference and Studio's public search with no API account.
import { readFileSync } from "node:fs";
import { modelPlanToWorkflow } from "../src/aiPlanner.ts";
import { runLiveWorkflow } from "../src/liveExecution.ts";
import { canvasReports, checkCanvasReport } from "../src/canvasReport.ts";

const [id = "q1", strategy = "ebd"] = process.argv.slice(2);
const bank = ["main", "ext4-main"].flatMap(name => JSON.parse(readFileSync(
  new URL(`../../experiments/rubric-eval-${name}.json`, import.meta.url), "utf8")).tasks);
const task = bank.find(t => t.id === id);
if (!task || !["ebd", "baseline"].includes(strategy)) throw new Error("Expected q1..q10 and ebd or baseline.");
const base = "http://127.0.0.1:5178";
const http = globalThis.fetch;
const get = async path => {
  const response = await http(base + path, { redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error("Studio is unavailable.");
  return response.json();
};
const { profiles } = await get("/api/planner");
const profile = profiles.find(p => p.id === "local" && !p.provider && p.model);
if (!profile || (await get("/api/telemetry?profile=local")).busy)
  throw new Error("Start Studio and select an idle Local model.");
const probe = process.argv.includes("--six-ready");
if (probe && id !== "q1") throw new Error("The controlled concurrency test is defined for Q1.");
const agentBudget = probe ? 8 : 6, maxOutputTokens = 64000;
function sixReady() {
  const tasks = ["PAC learning definition", "Learning theory examples", "Sample complexity",
    "VC dimension", "Hoeffding inequality", "Union bound"].map((label, n) => ({
      id: "s" + n, role: "Searcher", label, dependsOn: [],
      instruction: "Find evidence about " + label + " for a PAC learning article. Return at most 100 words.",
    }));
  const writer = { id: "report", role: "Writer", label: "PAC article",
    instruction: "Write a concise PAC learning article with derivations and source links.",
    dependsOn: tasks.map(t => t.id) };
  return { workflow: modelPlanToWorkflow({ tasks: [...tasks, writer] }, task.question, id, profile.model), model: profile.model };
}
let active = 0, peak = 0, serverPeak = 0, generationPeak = 0;
const timer = probe && setInterval(async () => {
  try {
    const { active = [] } = await get("/api/telemetry?profile=local");
    serverPeak = Math.max(serverPeak, active.length);
    generationPeak = Math.max(generationPeak, active.filter(a => a.metrics.phase === "generating").length);
  } catch { /* Telemetry is optional. */ }
}, 250);
const start = Date.now(), events = [], trace = [];
let graph = null, failure = false;
// The client uses relative URLs in a browser. Limit this CLI bridge to local Studio.
globalThis.fetch = (path, options) => {
  const body = JSON.parse(options.body);
  if (!["/api/plan", "/api/node", "/api/follow-ups"].includes(path) ||
      body.profile !== "local" || body.searchConfigId || body.maxOutputTokens !== maxOutputTokens)
    throw new Error("Unexpected model or search settings.");
  const search = body.node?.role === "Searcher";
  if (search) peak = Math.max(peak, ++active);
  return http(base + path, { ...options, redirect: "error" }).finally(() => { if (search) active--; });
};
try {
  await runLiveWorkflow({
    question: task.question, title: id, profile, strategy, agentBudget, maxOutputTokens,
    preparedPlan: probe ? sixReady() : undefined,
    signal: AbortSignal.timeout(300000),
    onGraph(workflow) { graph = workflow; },
    onEvent(e) {
      events.push(e);
      trace.push({ ms: Date.now() - start, node: e.nodeId, label: e.label, status: e.status,
        upstream: e.details?.upstream, sources: e.sources?.map(s => s.url),
        tool: e.tool?.name, partial: e.partial, notice: e.notice,
        error: e.status === "failed" ? e.message : undefined });
    },
  });
} catch (error) {
  console.error(error.message);
  failure = true;
} finally {
  if (timer) clearInterval(timer);
  globalThis.fetch = http;
}
const checks = checkCanvasReport(graph, events);
const reports = canvasReports(graph, events).map(e => e.message);
const started = new Set(events.filter(e => e.status === "running").map(e => e.nodeId)).size;
const concurrency = probe ? { peak, serverPeak, generationPeak, expected: strategy === "baseline" ? 6 : 4 } : undefined;
const passed = (!probe || peak === concurrency.expected) && !failure && started > 0 && started <= agentBudget &&
  !events.some(e => e.status === "failed" || e.partial) &&
  checks.every(c => c.status === "Pass");
console.log(JSON.stringify({ id, strategy, model: profile.model, agentBudget, maxOutputTokens,
  concurrency, elapsedMs: Date.now() - start, started, passed, trace, checks, reports }, null, 2));
if (!passed) process.exitCode = 1;

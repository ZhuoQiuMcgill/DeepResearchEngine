import { Readable } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { strategyConcurrency } from "../src/platform/search-capacity.js";

const fixture = vi.hoisted(() => ({
  values: { strategy: "baseline", question: "Original question", model: "haiku", researchers: "10", out: "fixture" },
  runOne: vi.fn(async () => ({ runId: "fixture", status: "ok" })),
}));
vi.mock("dotenv/config", () => ({}));
vi.mock("node:util", () => ({ parseArgs: () => ({ values: fixture.values }) }));
vi.mock("node:fs/promises", () => ({ mkdir: vi.fn(async () => {}) }));
vi.mock("../src/platform/run.js", () => ({ runOne: fixture.runOne }));
vi.mock("../src/observability/langfuse.js", () => ({ shutdownTracing: vi.fn(async () => {}) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
  fixture.runOne.mockClear();
});

it.each([["baseline", 6], ["ebd", 4], ["other", 4]])("sets %s concurrency to %s", (strategy, expected) => {
  expect(strategyConcurrency(String(strategy))).toBe(expected);
});

it.each(["baseline", "ebd"])("uses strategy concurrency in the normal %s research CLI", async (strategy) => {
  fixture.values.strategy = strategy;
  const exit = vi.fn();
  vi.stubGlobal("process", { exit });
  vi.spyOn(console, "log").mockImplementation(() => {});
  await import("../src/cli/research.js");
  expect(fixture.runOne).toHaveBeenCalledWith(expect.objectContaining({
    strategy: { name: strategy }, concurrency: strategyConcurrency(strategy), researchersTotal: 10,
  }), expect.any(Function));
  expect(exit).toHaveBeenCalledWith(0);
});

it.each(["baseline", "ebd"])("uses strategy concurrency in the native %s UI job", async (strategy) => {
  vi.stubGlobal("process", { stdin: Readable.from([JSON.stringify({
    kind: "research", question: "Original question", strategy, profile: "haiku", researchers: 9, maxOutputTokens: 64000,
  })]) });
  vi.spyOn(console, "log").mockImplementation(() => {});
  await import("../src/cli/ui-job.js");
  expect(fixture.runOne).toHaveBeenCalledWith(expect.objectContaining({
    strategy: { name: strategy }, concurrency: strategyConcurrency(strategy), researchersTotal: 9, maxOutputTokens: 64000,
  }), undefined, expect.objectContaining({ onReady: expect.any(Function) }));
});

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { runOne } from "../src/platform/run.js";

// Exercise the real LangGraph module and platform recorder, with all external
// model, researcher, writer, strategy and tracing calls replaced by fixtures.
vi.mock("../src/config/models.js", async (original) => ({
  ...(await original<typeof import("../src/config/models.js")>()),
  createChatModel: () => ({}),
}));
vi.mock("../src/observability/langfuse.js", () => ({
  startTracing: async () => ({ flush: async () => {} }),
}));
vi.mock("../src/platform/strategies.js", () => ({
  createStrategy: async () => ({
    name: "fixture",
    init: async () => ({
      state: null,
      decision: {
        briefs: [
          {
            objective: "Find a source",
            keyQuestions: ["Which primary source?"],
          },
        ],
        stop: false,
        rationale: "Start research",
      },
    }),
    observe: async () => ({
      state: null,
      decision: { briefs: [], stop: true, rationale: "Enough material" },
    }),
    finalize: async () => ({
      material: [{ label: "Fixture", notes: "Fixture notes" }],
    }),
  }),
}));
vi.mock("../src/research/researcher.js", () => ({
  createResearcher: () => async (_question: string, brief: object) => ({
    brief,
    status: "ok",
    notes: "Fixture notes",
    sources: [],
    queries: [],
    usage: { inputTokens: 0, outputTokens: 0, searches: 0, pageReads: 0 },
    model: "fixture",
    durationMs: 1,
    unlistedCitations: [],
    diagnostics: [],
  }),
}));
vi.mock("../src/writer/writer.js", () => ({
  createWriter: () => async () => ({
    report: "# Fixture report",
    diagnostics: [],
  }),
}));

describe("native UI progress recording", () => {
  it("captures actual LangGraph boundaries and never serializes its UI hook into config", async () => {
    const folder = await mkdtemp(join(tmpdir(), "native-progress-test-"));
    try {
      const ready = vi.fn();
      const summary = await runOne(
        {
          question: "Original question",
          profile: "haiku",
          strategy: { name: "baseline" },
          researchersTotal: 1,
          maxRounds: 2,
          concurrency: 1,
          researcherTimeoutMs: 1000,
          outDir: folder,
        },
        undefined,
        { onReady: ready },
      );
      expect(summary.status).toBe("ok");
      expect(ready).toHaveBeenCalledWith(summary.runId);
      const events = (await readFile(join(summary.dir, "events.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(
        events
          .filter((event) => event.type === "node-start")
          .map((event) => event.data.node),
      ).toEqual(["plan", "research", "observe", "finalize", "write"]);
      expect(
        events.find(
          (event) =>
            event.type === "node-start" && event.data.node === "research",
        ).data,
      ).toMatchObject({ briefId: "r1-b1", round: 1 });
      expect(events.filter((event) => event.type === "node-end")).toHaveLength(
        5,
      );
      expect(
        events.every((event) => Number.isFinite(Date.parse(event.at))),
      ).toBe(true);
      expect(
        await readFile(join(summary.dir, "config.json"), "utf8"),
      ).not.toContain("onReady");
    } finally {
      if (folder.startsWith(join(tmpdir(), "native-progress-test-")))
        await rm(folder, { recursive: true, force: true });
    }
  });
});

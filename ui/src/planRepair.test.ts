import { afterEach, describe, expect, it, vi } from "vitest";
import { modelPlanToWorkflow, requestModelPlan } from "./aiPlanner";

const task = (id: string, role = "Searcher", dependsOn: string[] = []) => ({
  id,
  role,
  label: id,
  instruction: `Full instruction ${id}`,
  dependsOn,
});
const question =
  "Compare Wikipedia and OpenStreetMap accuracy. Preserve this question verbatim.";
function response(plan: unknown, extra = {}, ok = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok,
      json: async () => ({ plan, model: "test-model", ...extra }),
    }),
  );
}
const run = (q = question, budget = 8, strategy: "ebd" | "baseline" = "ebd") =>
  requestModelPlan(
    q,
    "test",
    new AbortController().signal,
    "api",
    undefined,
    undefined,
    budget,
    strategy,
  );
afterEach(() => vi.unstubAllGlobals());
describe("planner response repair", () => {
  it("normalizes representations and preserves full instructions and exact question", async () => {
    const instruction = "Detailed instructions ".repeat(50);
    response({
      tasks: [
        {
          task_id: 1,
          role: " searcher ",
          title: "Long label ".repeat(30),
          prompt: instruction,
        },
        {
          id: 2,
          role: "writer",
          label: "Report",
          instruction: "Synthesize",
          dependencies: "1",
        },
      ],
    });
    const result = await run();
    expect(result.planNotice).toContain("Normalized");
    expect(result.workflow.question).toBe(question);
    expect(result.workflow.nodes[0].data.prompt).toContain(instruction);
    expect(result.workflow.nodes[0].data.label.length).toBeLessThanOrEqual(120);
    expect(result.workflow.edges[0].source).toBe("1");
  });
  it("leaves a valid plan undisclosed as repaired", async () => {
    response({ tasks: [task("s"), task("w", "Writer", ["s"])] });
    expect((await run()).planNotice).toBeUndefined();
  });
  it.each([
    { tasks: [task("s")] },
    { tasks: [task("s", "Shell"), task("w", "Writer", ["s"])] },
    { tasks: [task("s"), task("s"), task("w", "Writer", ["s"])] },
    { tasks: [task("s", "Searcher", ["w"]), task("w", "Writer", ["s"])] },
    { tasks: [task("w", "Writer", ["missing"])] },
    { tasks: [{ ...task("s"), prompt: "Conflicting instruction" }] },
  ])(
    "replaces unusable results without executing their tasks",
    async (plan) => {
      response(plan);
      const result = await run();
      expect(result.planNotice).toContain("deterministic replacement");
      const searches = result.workflow.nodes.filter(
        (n) => n.data.role === "Searcher",
      );
      expect(searches).toHaveLength(2);
      expect(
        searches.every((search) =>
          search.data.searchQuery?.includes("Wikipedia"),
        ),
      ).toBe(true);
      expect(new Set(searches.map((n) => n.data.prompt)).size).toBe(2);
      expect(result.workflow.nodes.length + 1).toBeLessThanOrEqual(8);
      expect(
        result.workflow.edges.every(
          (e) => !searches.some((s) => s.id === e.target),
        ),
      ).toBe(true);
    },
  );
  it.each([
    ["What is EBD?", 12, 1],
    ["Compare online map services and their limitations.", 8, 3],
    ["Compare online map services and their limitations.", 4, 2],
    ["Use 6 searchers to compare online maps", 8, 6],
  ] as const)(
    "scales the replacement plan for %s within %i slots",
    async (q, budget, expected) => {
      response({});
      const { workflow } = await run(q, budget);
      expect(
        workflow.nodes.filter((n) => n.data.role === "Searcher"),
      ).toHaveLength(expected);
      expect(workflow.nodes.length + 1).toBeLessThanOrEqual(budget);
    },
  );
  it.each([6, 8])(
    "keeps distinct topical hosted queries for %i replacement Searchers",
    async (count) => {
      response({ malformed: true });
      const q = `Please use ${count} searchers to compare Wikipedia and OpenStreetMap accuracy. ${"Preserve this exact original question verbatim. ".repeat(5)}`;
      const { workflow } = await run(q, count + 2);
      expect(workflow.question).toBe(q);
      const searches = workflow.nodes.filter(
        (node) => node.data.role === "Searcher",
      );
      expect(searches).toHaveLength(count);
      // These are the first three retained keywords of publicFallback's focused
      // query, not just distinct full strings whose differences get truncated.
      const leading = searches.map((node) => {
        const query = node.data.searchQuery!;
        expect(query.length).toBeLessThanOrEqual(160);
        const terms = [
          ...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu)),
        ].slice(0, 3);
        expect(terms.slice(1)).toEqual(["wikipedia", "openstreetmap"]);
        return terms.join(" ");
      });
      expect(new Set(leading).size).toBe(count);
      expect(searches.every((node) => node.data.prompt.includes(q))).toBe(true);
    },
  );
  it("honors explicit search/review counts and strategy", async () => {
    response({});
    const q = "Use 2 searchers and 2 agents for review of Wikipedia accuracy";
    const { workflow } = await run(q, 6, "baseline");
    expect(workflow.question).toBe(q);
    expect(
      workflow.nodes.filter((n) => n.data.role === "Searcher"),
    ).toHaveLength(2);
    expect(workflow.nodes.filter((n) => n.data.role === "Reader")).toHaveLength(
      2,
    );
    expect(
      workflow.nodes.every((n) =>
        n.data.prompt.includes("Studio Baseline strategy"),
      ),
    ).toBe(true);
  });
  it("does not hide HTTP, rejection, network, or abort failures", async () => {
    response({}, { error: "Configuration missing" }, false);
    await expect(run()).rejects.toThrow("Configuration missing");
    response({}, { refusal: "Rejected" });
    await expect(run()).rejects.toThrow("Rejected");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("Network failure")),
    );
    await expect(run()).rejects.toThrow("Network failure");
    response({});
    const controller = new AbortController();
    controller.abort();
    await expect(
      requestModelPlan(
        question,
        "test",
        controller.signal,
        undefined,
        undefined,
        undefined,
        8,
      ),
    ).rejects.toThrow("aborted");
  });
  it("keeps direct conversion strict", () => {
    expect(() =>
      modelPlanToWorkflow(
        { tasks: [{ ...task("s"), dependsOn: undefined }] },
        question,
        "test",
        "test",
      ),
    ).toThrow("incomplete");
  });
  it("copies only valid explicit Searcher queries", () => {
    for (const [searchQuery, expected] of [
      ["  accuracy studies  ", "accuracy studies"],
      ["bad\nquery", undefined],
      ["x".repeat(161), undefined],
      ["   ", undefined],
    ] as const) {
      const workflow = modelPlanToWorkflow(
        {
          tasks: [
            { ...task("s"), searchQuery },
            { ...task("w", "Writer", ["s"]), searchQuery: "writer query" },
          ],
        },
        question,
        "test",
        "test",
      );
      expect(workflow.nodes[0].data.searchQuery).toBe(expected);
      expect(workflow.nodes[1].data.searchQuery).toBeUndefined();
    }
  });
});

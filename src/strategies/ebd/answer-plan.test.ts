import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { ResearchResult } from "../../core/index.js";
import { ANSWER_GUIDANCE, ANSWER_TOOL } from "./answer-plan.js";
import { PLAN_TOOL } from "./environment.js";
import ebd from "./index.js";
import { readResult } from "./rounds/evidence.js";
import type { EbdState } from "./state.js";
import { buildSynthesis } from "./synthesis.js";

const question = "Compare two library sites. Give a one-page summary, then a detailed table with a rating from 1 to 5.";
const plan = {
  status: "ok", restated_request: question,
  directives: [{ kind: "report_format", text: "One page for the summary.", quote: "one-page summary" }],
  parts: ["Access", "Cost"].map((name) => ({
    name, need: "necessary", requirement: `Compare both sites on ${name}.`,
    objective: `Establish the evidence about ${name} for the two library sites.`,
    questions: ["North", "South"].map((site) => ({ text: `What is known about ${name} at the ${site} site?`, priority: "essential", kind: "social" })),
    source_hints: [],
  })),
};
const section = {
  id: "E1", delivery: "Rate access from 1 to 5, with 5 best, in the detailed table.",
  answer: "The North site is accessible by bus during the day.",
  support: ["r1-b1-f1"], counter: ["r1-b1-f2"], qualification: "Evening service is limited.",
};
const ctx = (model: BaseChatModel) => ({
  model, round: 1, runId: "v3", today: "2026-12-12",
  budget: { researchersTotal: 4, researchersUsed: 0, researchersRemaining: 4, toolCallsPerResearcher: 12 },
});

function fake(reply: object) {
  const calls: { name: string; input: string }[] = [];
  const model = {
    bindTools: (tools: { function: { name: string } }[]) => ({
      invoke: async (messages: BaseMessage[]) => {
        const name = tools[0]!.function.name;
        calls.push({ name, input: String(messages.at(-1)!.content) });
        if (reply instanceof Error) throw reply;
        return new AIMessage({ content: "", tool_calls: [{ name, args: { ...reply }, id: "c", type: "tool_call" }] });
      },
    }),
  } as unknown as BaseChatModel;
  return { model, calls };
}

async function researched() {
  const { model, calls } = fake(plan);
  const step = await ebd.create().init({ question }, ctx(model));
  expect(calls.map((c) => c.name)).toEqual([PLAN_TOOL]);
  const state = step.state as EbdState;
  const findings = [
    ["Daytime buses stop at North. [Schedule](https://bus.example/day)", "No late bus. [Update](https://town.example/night)", "South has a ramp. [Map](https://town.example/map)"],
    ["Land at North is leased. [Lease](https://council.example/lease)"],
  ];
  step.decision.briefs.forEach((brief, i) => {
    const result: ResearchResult = {
      brief: { ...brief, constraints: brief.constraints ?? [], sourceHints: brief.sourceHints ?? [], round: 1, id: `r1-b${i + 1}` }, status: "ok",
      notes: [`## [${brief.tag}] Site comparison`, "### Cited Findings", ...findings[i]!.map((s) => "- " + s), "### Gaps", "- No cost forecast."].join("\n"),
      sources: [], queries: [], model: "fake", diagnostics: [], unlistedCitations: [], durationMs: 1,
      usage: { inputTokens: 0, outputTokens: 0, searches: 0, pageReads: 0 },
    };
    const { record, evidence } = readResult(result);
    state.results.push(record);
    state.evidence.push(...evidence);
  });
  const [access, cost] = state.map!.events;
  Object.assign(access!.parts[0]!, { status: "confirmed", evidence: ["r1-b1-f1", "r1-b1-f2"] });
  Object.assign(access!.parts[1]!, { status: "confirmed", evidence: ["r1-b1-f3"] });
  Object.assign(cost!.parts[0]!, { status: "confirmed", evidence: ["r1-b2-f1"] });
  return state;
}

describe("answer planning on frozen notes", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("ties each conclusion and caveat to the right notes, preserving the question, material and V2 gaps", async () => {
    const state = await researched();
    const before = structuredClone(state);
    const { model, calls } = fake({ sections: [section] });
    const v2 = await ebd.create({ answerPlanning: false }).finalize(state, ctx(model));
    expect(calls).toHaveLength(0);
    expect(v2).toEqual(buildSynthesis(state));
    const v3 = await ebd.create().finalize(state, ctx(model));
    expect(state).toEqual(before);
    expect(calls.map((c) => c.name)).toEqual([ANSWER_TOOL]);
    expect(JSON.parse(calls[0]!.input).request).toBe(question);
    expect(calls[0]!.input).not.toMatch(/https?:|r1-b1-g1/);
    expect(v3.material).toEqual(v2.material);
    expect(v3.outline).toEqual(v2.outline);
    expect(v3.guidance).toContain(ANSWER_GUIDANCE);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("1 of 2 requirements"));
    for (const text of [section.delivery, section.answer, section.qualification, "Support — notes 1 (bus.example", "Counterevidence — notes 1 (town.example", "South has a ramp", "Compare both sites on Cost.", "What is known about Cost at the South site?", "one-page summary"]) {
      expect(v3.guidance).toContain(text);
    }
    expect(v3.guidance).not.toMatch(/r\d+-b\d+-[fg]\d+|https?:/);
  });

  it("keeps valid sections in request order when another section uses an unrelated source", async () => {
    const state = await researched();
    const { model } = fake({ sections: [
      { ...section, id: "E2", answer: "Unrelated cost figure." },
      { ...section, delivery: "A".repeat(190) },
      { ...section, answer: "Duplicate conclusion." },
    ] });
    const input = await ebd.create().finalize(state, ctx(model));
    expect(input.guidance).toContain(section.answer);
    expect(input.guidance).toContain("Compare both sites on Cost.");
    expect(input.guidance).not.toMatch(/Unrelated cost figure|Duplicate conclusion/);
  });

  it.each([
    { support: [] }, { support: ["r1-b1-g1"] }, { support: ["r1-b1-f999"] },
    { counter: ["r1-b1-f1"] }, { qualification: "" }, { id: "E9" },
    { answer: "See https://invented.example" }, { delivery: "Use r1-b2-f1" },
    { answer: "x".repeat(2000) },
  ])("falls back on invalid evidence or prose %#", async (override) => {
    const state = await researched();
    const { model, calls } = fake({ sections: [{ ...section, ...override }] });
    expect(await ebd.create().finalize(state, ctx(model))).toEqual(buildSynthesis(state));
    expect(calls).toHaveLength(1);
  });

  it("excludes out-of-scope evidence even when an analyst cited it", async () => {
    const state = await researched();
    state.conflicts.push({
      id: "C1", type: "off_target", about: "Q2", statement: "A different town.", sideA: ["r1-b1-f1"], sideB: [],
      settleBy: "", condition: "", status: "open", claim: null, createdRound: 1, settledRound: null, settleGoal: null, checkedBy: null,
    });
    const { model, calls } = fake({ sections: [section] });
    expect(await ebd.create().finalize(state, ctx(model))).toEqual(buildSynthesis(state));
    expect(calls[0]!.input).not.toContain("Daytime buses");
  });

  it("can use both sides of a dispute and evidence found by a follow-up for this requirement", async () => {
    const state = await researched();
    const event = state.map!.events[0]!;
    event.parts[0]!.evidence = ["r1-b1-f1"];
    event.parts[1]!.evidence = [];
    const main = state.goals.find((g) => g.id === event.goalId)!;
    state.goals.push({
      ...main, id: "Q5", text: "Access after hours", leadsTo: [main.id],
      origin: { type: "gap", evidence: ["r1-b1-g1"] }, evidence: ["r1-b1-f3"], status: "answered",
    });
    state.conflicts.push({
      id: "C1", type: "source_vs_source", about: main.id, statement: "The timetables differ.", sideA: ["r1-b1-f1"], sideB: ["r1-b1-f2"],
      settleBy: "", condition: "", status: "disputed", critical: true, claim: null, createdRound: 1, settledRound: 1, settleGoal: null, checkedBy: null,
    });
    const { model, calls } = fake({ sections: [{ ...section, support: ["r1-b1-f1", "r1-b1-f3"] }] });
    const input = await ebd.create().finalize(state, ctx(model));
    const { requirements } = JSON.parse(calls[0]!.input);
    expect(requirements[0].conflicts).toMatchObject([{ side_a: ["r1-b1-f1"], side_b: ["r1-b1-f2"], status: "disputed" }]);
    expect(requirements[0].followUp).toEqual(["r1-b1-f3"]);
    expect(requirements[1].followUp).toEqual([]);
    expect(input.guidance).toContain("The timetables differ.");
    expect(input.guidance).toContain("South has a ramp");
  });

  it("does not redo research or block the writer on a model error", async () => {
    const state = await researched();
    const { model, calls } = fake(new Error("provider timeout"));
    expect(await ebd.create().finalize(state, ctx(model))).toEqual(buildSynthesis(state));
    expect(calls).toHaveLength(1);
    expect(console.warn).toHaveBeenCalledWith("[ebd] Answer planner call failed. Using V2 guidance.");
  });

  it("skips planning on a legacy plan or without a usable cited finding", async () => {
    const state = await researched();
    const { model, calls } = fake({ sections: [section] });
    for (const input of [
      { ...state, map: null },
      { ...state, evidence: [] },
      { ...state, results: [] },
      { ...state, results: state.results.map((r) => ({ ...r, status: "failed" as const })) },
      { ...state, analysis: { ...state.analysis, status: "out_of_scope" as const } },
    ]) {
      expect(await ebd.create().finalize(input, ctx(model))).toEqual(buildSynthesis(input));
    }
    expect(calls).toHaveLength(0);
  });
});

import { expect, it } from "vitest";
import { runUsage } from "./runUsage";
import { freshMetrics } from "../server/telemetry";
import type { RunEvent } from "./workflow";

function step(
  nodeId: string,
  inputTokens: number | null,
  outputTokens: number | null,
): RunEvent {
  return {
    nodeId,
    id: nodeId,
    label: nodeId,
    message: "",
    time: "",
    status: "done",
    performance: {
      model: "sample",
      metrics: { ...freshMetrics(), inputTokens, outputTokens },
      runtime: { engine: "Anthropic", context: null, slots: null },
      config: { temperature: null, maxOutputTokens: 64000, thinking: "off" },
    },
  };
}

it("counts stored completions once per node, including the planning step", () => {
  const plan = step("@plan", 500, 20);
  const search = step("search", 230, 53);
  expect(
    runUsage(
      [plan, search, search, { ...plan, nodeId: "active", status: "running" }],
      { profile: "api", keySource: "Environment key" },
    ),
  ).toMatchObject({
    source: "Anthropic API · Environment key",
    input: 730,
    output: 73,
    measured: 2,
    steps: 3,
  });
});

it("never infers account ownership from old runs or turns unknown usage into zero", () => {
  expect(
    runUsage([step("search", null, null)], { profile: "api" }),
  ).toMatchObject({
    source: "Anthropic API",
    input: null,
    output: null,
    measured: 0,
  });
  expect(
    runUsage([{ ...step("writer", 35, 1), performance: undefined }], {}).source,
  ).toBe("Route unrecorded");
});

it("distinguishes model tokens from optional API search and partial counts", () => {
  const result = runUsage([step("s", 0, null)], {
    profile: "local",
    apiSearch: true,
  });
  expect(result).toMatchObject({
    source: "Local model · API search",
    input: 0,
    output: null,
    measured: 0,
    steps: 1,
  });
  expect(result.counts).toBe("0 in · — out");
});

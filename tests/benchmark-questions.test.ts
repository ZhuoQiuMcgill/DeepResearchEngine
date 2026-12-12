import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { TASKS } from "../src/config/tasks.js";
import { planJobs } from "../src/platform/experiment.js";
import primary from "../experiments/rubric-eval-main.json" with { type: "json" };
import haiku from "../experiments/rubric-eval-haiku-v2.json" with { type: "json" };
import deepseek from "../experiments/rubric-eval-deepseek-v2.json" with { type: "json" };
import extension from "../experiments/rubric-eval-ext4-main.json" with { type: "json" };
import extraDeepseek from "../experiments/rubric-eval-ext4-deepseek.json" with { type: "json" };

describe("ResearchRubrics question bank", () => {
  it("preserves the six questions from engine revision 92f037b, including line breaks", () => {
    const ids = ["q1", "q2", "q3", "q4", "q5", "q6"];
    const prompts = ids.map(id => ({ id, question: TASKS[id] }));
    expect(prompts).toEqual(primary.tasks);
    expect(createHash("sha256").update(JSON.stringify(prompts)).digest("hex"))
      .toBe("3367fc6a03cfa8cd7e73f3ae1ca484a26c8acc119bf32c16560e1f9dd43dc58c");
  });

  it("preserves the four additional prompts from round 3, including line breaks", () => {
    const prompts = ["q7", "q8", "q9", "q10"].map(id => ({ id, question: TASKS[id] }));
    expect(prompts).toEqual(extension.tasks);
    expect(createHash("sha256").update(JSON.stringify(prompts)).digest("hex"))
      .toBe("6af32e09bd8df2decfe59aedc34aacdd5eb354d62a9cc1cba64163e9942b7f92");
  });

  for (const spec of [primary, haiku, deepseek, extension, extraDeepseek]) {
    it(`pairs identical tasks and budgets without calling a provider in ${spec.name}`, () => {
      const expected = spec.name.includes("ext4") ? extension.tasks : primary.tasks;
      const { jobs, spec: settings } = planJobs(spec);
      expect(planJobs({ ...spec, tasks: expected.map(t => t.id) }).jobs).toEqual(jobs);
      expect(settings.budget.researchersTotal).toBe(6);
      expect(settings.concurrency).toBe(4);
      expect(jobs).toHaveLength(expected.length * 2 * spec.models.length);
      for (const model of spec.models) for (const t of expected) {
        const pair = jobs.filter(j => j.taskId === t.id && j.model === model);
        expect(pair.map(j => j.strategy.name).sort()).toEqual(["baseline", "ebd"]);
        expect(pair.map(j => j.question)).toEqual([t.question, t.question]);
      }
    });
  }
});

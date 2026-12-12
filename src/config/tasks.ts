/**
 * Test questions. They are used verbatim: never expand, translate or rephrase.
 */
import benchmark from "../../experiments/rubric-eval-main.json" with { type: "json" };
import extension from "../../experiments/rubric-eval-ext4-main.json" with { type: "json" };

export const TASKS: Record<string, string> = {
  ...Object.fromEntries([...benchmark.tasks, ...extension.tasks].map(({ id, question }) => [id, question])),
  ebd: "What is EBD (Environment Based Design)?",
  headset: "compare meta quest 3 and apple vision pro",
  flight: "How do I flight from GuangZhou to Montreal?",
  sleep: "What food can help me sleep well?",
};

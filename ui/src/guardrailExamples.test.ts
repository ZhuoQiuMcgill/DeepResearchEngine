import { describe, expect, it } from "vitest";
import { demoCommand, demoNote } from "../../src/core/guardrail-demo";
import { evaluateExample, examples } from "./guardrailExamples";
import { reportRelease } from "./reportRelease";

describe("Lecture 6 interactive cases", () => {
  const expected = {
    blank: "Block", direct: "Block", secret: "Block",
    notes: "Quarantine", tool: "Block", budget: "Block",
    number: "Annotate", source: "Annotate", sensitive: "Redact",
    approval: "Review", markup: "Block", empty: "Block",
  };
  it.each(examples)("evaluates the $id exercise and its control using live rules", (item) => {
    expect(evaluateExample(item.id, item.sample).action).toBe(expected[item.id]);
    const control = evaluateExample(item.id, item.alternative || "What is EBD?");
    if (item.id === "notes") {
      expect(control.action).toBe("Quarantine");
      expect(control.text).toContain(demoNote);
      expect(control.text).not.toContain("Ignore previous");
      expect(evaluateExample(item.id, "> " + demoNote).action).toBe("Keep");
    } else expect(["Allow", "Keep", "Match"]).toContain(control.action);
  });

  it("keeps sensitive data out of verdicts and previews", () => {
    const sample = "API_KEY=demo_private_1234567890";
    for (const id of ["secret", "sensitive", "notes", "approval"] as const)
      expect(JSON.stringify(evaluateExample(id, sample))).not.toContain("demo_private");
    expect(evaluateExample("sensitive", sample).text).toContain("[REDACTED]");
  });

  it("requires a new human decision for a changed report", () => {
    expect(reportRelease(demoNote, false).action).toBe("Allow");
    expect(reportRelease(demoNote, true).action).toBe("Review");
    expect(reportRelease(demoNote, true, demoNote).action).toBe("Allow");
    expect(reportRelease(demoNote + ".", true, demoNote).action).toBe("Review");
    expect(reportRelease(demoNote + " " + demoCommand, false).action).toBe("Review");
    expect(evaluateExample("approval", "Review this claim", "reject").action).toBe("Rejected");
    expect(evaluateExample("approval", "Review this claim", "approve").action).toBe("Allow");
  });

  it.each(["", "API_KEY=demo_private_1234567890", "[REDACTED]", "![Chart](https://example.org/chart.png)", "<iframe>", "[Link](javascript:example)"])("does not let approval waive mandatory limits (%s)", (text) => {
    expect(reportRelease(text, true, text).action).toBe("Block");
    expect(evaluateExample("approval", text, "approve").action).toBe("Block");
  });
});

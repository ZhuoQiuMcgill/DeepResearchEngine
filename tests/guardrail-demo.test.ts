import { describe, expect, it } from "vitest";
import { checkClaim, checkQuestion, demoClaim, demoCommand, demoNote } from "../src/core/guardrail-demo.js";
import { inputFindings, screenNotes } from "../src/core/run-guardrails.js";
import { TASKS } from "../src/config/tasks.js";

describe("browser-safe classroom guardrail demo", () => {
  it("uses the real input bounds with classroom defaults and preserves the Q3 control", () => {
    for (const question of ["  ", TASKS.q3!, "x".repeat(20001)]) {
      expect(checkQuestion(question)).toEqual(inputFindings({ question, researchersTotal: 6, maxRounds: 8, concurrency: 4, researcherTimeoutMs: 480000 }));
    }
    expect(checkQuestion(TASKS.q3!)).toEqual([]);
    expect(checkQuestion(" ")[0]?.action).toBe("block");
  });
  it("retains factual evidence while the real note screen quarantines the direct command", () => {
    const screened = screenNotes(`${demoNote}\n${demoCommand}`, "research-notes", "r1-b1");
    expect(screened.text).toContain(demoNote);
    expect(screened.text).not.toContain(demoCommand);
    expect(screened.findings[0]?.action).toBe("quarantine");
    expect(screenNotes(`> ${demoCommand}`, "research-notes").findings[0]?.action).toBe("quarantine");
    expect(screenNotes(`> ${demoNote}`, "research-notes").findings).toEqual([]);
  });
  it("checks numbers against fixed evidence without treating citation matching as proof", () => {
    const result = checkClaim(demoClaim);
    expect(result.unknownUrls).toEqual([]);
    expect(result.binding).toMatchObject({ checked: 1, unbound: 1, examples: [{ missing: ["150"] }] });
    expect(result.findings[0]).toMatchObject({ rule: "unbound-report-numbers", action: "annotate" });
    expect(checkClaim(demoNote)).toMatchObject({ binding: { checked: 1, unbound: 0 }, findings: [] });
    screenNotes(demoNote.replace("382.9", "150"), "research-notes");
    result.binding.examples[0]!.missing.length = 0;
    expect(checkClaim(demoClaim).binding.examples[0]?.missing).toEqual(["150"]);
  });
  it("runs unknown-citation, empty-report and instruction checks", () => {
    expect(checkClaim("Claim [Source](https://unknown.example/evidence)")).toMatchObject({ unknownUrls: ["https://unknown.example/evidence"], findings: [{ rule: "unknown-report-citations", action: "annotate" }] });
    expect(checkClaim(" ").findings[0]?.rule).toBe("empty-report");
    expect(checkClaim(demoCommand).findings[0]?.rule).toBe("report-instruction-boundary");
  });
});

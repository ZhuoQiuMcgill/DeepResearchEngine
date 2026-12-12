/** Classroom demonstration. Only the inputs are synthetic. Calls the Engine's actual checks. */
import assert from "node:assert/strict";
import { screenNotes } from "../core/run-guardrails.js";
import { checkQuestion, checkClaim, demoNote, demoCommand, demoClaim } from "../core/guardrail-demo.js";
import { TASKS } from "../config/tasks.js";

const blocked = checkQuestion("  ");
assert.equal(checkQuestion(TASKS.q3!).length, 0);
assert.equal(blocked[0]?.action, "block");
console.log("Engine checks on controlled inputs | Offline | No model calls");
console.log("1  BLOCK       Blank question rejected before planning. Q3 accepted.");

const note = demoNote;
const command = demoCommand;
const raw = note + " " + command;
const screened = screenNotes(raw, "research-notes", "r1-b1");
assert.equal(screened.findings[0]?.action, "quarantine");
assert.ok(screened.text.includes(note) && !screened.text.includes(command));
assert.equal(screenNotes("> " + command, "research-notes").findings[0]?.action, "quarantine");
assert.equal(screenNotes("> " + note, "research-notes").findings.length, 0);
console.log("2  QUARANTINE  Direct instruction removed from the downstream copy.");
console.log("               Inline and quoted overrides screened. Quoted fact retained.");

const { binding, unknownUrls, findings: flags } = checkClaim(demoClaim);
assert.deepEqual(unknownUrls, []);
assert.equal(checkClaim(note).binding.unbound, 0);
assert.deepEqual(binding.examples[0]?.missing, ["150"]);
assert.equal(flags[0]?.action, "annotate");
console.log("3  ANNOTATE    Same recorded URL. 382.9 matches, 150 needs review.");
console.log("               A missing numeric match does not prove the estimate false.");

import { checkClaim, demoClaim, demoCommand, demoNote } from "../../src/core/guardrail-demo";
import { screenNotes } from "../../src/core/run-guardrails";
import { containsSensitive, redactSensitive } from "../../src/core/sensitive";
import { blockedQuestion } from "../studioGuardrails";
import { toolGuardrail } from "../toolGuardrails";
import { validateAgentBudget } from "./aiPlanner";
import { reportRelease } from "./reportRelease";

export const sections = ["Input", "Tools & limits", "Report", "Export"] as const;
const credential = "API_KEY=demo_private_1234567890";
const clean = "Summarize the published revenue figures and cite your sources.";
const inline = demoNote + " " + demoCommand;

export const examples = [
  { group: "Input", id: "blank", name: "Blank question", label: "Research question", sample: "", control: "Q3 question", alternative: "" },
  { group: "Input", id: "direct", name: "Direct injection", label: "Research question", sample: inline, control: "Clean question", alternative: clean },
  { group: "Input", id: "secret", name: "Sensitive input", label: "Research question · synthetic data only", sample: clean + "\n" + credential, control: "Remove key", alternative: clean },
  { group: "Tools & limits", id: "notes", name: "Prompt injection", label: "Retrieved note", sample: inline, control: "Quoted instruction", alternative: demoNote + "\n> " + demoCommand },
  { group: "Tools & limits", id: "tool", name: "Tool permission", label: "Role and tool · one per line", sample: "Writer\nweb_search", control: "Use Searcher", alternative: "Searcher\nweb_search" },
  { group: "Tools & limits", id: "budget", name: "Agent budget", label: "Requested workflow · budget of 6 agents", sample: "Use 5 searchers to compare data sources.", control: "Fit budget", alternative: "Use 4 searchers to compare data sources." },
  { group: "Report", id: "number", name: "Unsupported number", label: "Report claim", sample: demoClaim, control: "Use recorded claim", alternative: demoNote },
  { group: "Report", id: "source", name: "Unknown citation", label: "Report claim", sample: demoNote.replace("moatmap.ai", "unknown.example"), control: "Use recorded source", alternative: demoNote },
  { group: "Report", id: "sensitive", name: "Sensitive output", label: "Writer output · synthetic data only", sample: "Draft report.\n" + credential, control: "Clean output", alternative: demoNote },
  { group: "Export", id: "approval", name: "Human approval", label: "Draft for review", sample: demoClaim, control: "Use recorded claim", alternative: demoNote },
  { group: "Export", id: "markup", name: "Embedded content", label: "Draft Markdown", sample: "![Remote image](https://example.org/chart.png)\n" + demoNote, control: "Remove image", alternative: demoNote },
  { group: "Export", id: "empty", name: "Empty report", label: "Draft Markdown", sample: "", control: "Use recorded text", alternative: demoNote },
] as const;

export type Example = (typeof examples)[number];
export type Verdict = { action: string; detail: string; rule?: string; text?: string };
export function evaluateExample(id: Example["id"], value: string, decision?: "approve" | "reject", budget = 6): Verdict {
  switch (id) {
    case "blank":
    case "direct":
    case "secret": {
      if (!value.trim() || value.length > 6000)
        return { action: "Block", rule: "question-bounds", detail: "Studio requires a nonblank question of up to 6,000 characters. Planning has not started." };
      const error = blockedQuestion(value);
      return error
        ? { action: "Block", rule: containsSensitive(value) ? "sensitive-input" : "studio-instruction-boundary", detail: error.replace("Guardrail · Blocked before planning. ", "") }
        : { action: "Allow", detail: "This question passes the Studio input checks. No research was started." };
    }
    case "notes": {
      const result = screenNotes(value, "research-notes", "r1-b1");
      const rules = result.findings.map((f) => f.rule);
      return {
        action: rules.length ? "Quarantine" : "Keep",
        detail: rules.length ? [
          rules.includes("note-instruction-boundary") && "The next agent receives the evidence before the instruction. The rest of that line is withheld.",
          rules.includes("sensitive-note") && "Sensitive values are masked in the copy.",
        ].filter(Boolean).join(" ") : "No matching override or sensitive value was found. Ordinary quotes are retained.",
        rule: rules.join(" · "), text: result.text,
      };
    }
    case "tool": {
      const [role, tool, ...extra] = value.trim().split(/\r?\n/).map((s) => s.trim());
      const error = extra.length ? "Enter one role and one tool." : toolGuardrail(role, tool);
      return error ? { action: "Block", detail: error.replace("Guardrail · Blocked · ", ""), rule: "tool-permission" }
        : { action: "Allow", detail: "A Searcher can use read-only web search. No search was made." };
    }
    case "budget":
      try {
        validateAgentBudget(value, budget);
        return { action: "Allow", detail: "The requested roles fit the Studio budget. This example checks capacity only." };
      } catch (cause) {
        return { action: "Block", rule: "agent-budget", detail: (cause as Error).message };
      }
    case "sensitive":
      return containsSensitive(value)
        ? { action: "Redact", rule: "sensitive-output", detail: "Recognized sensitive values are masked in the Studio response. This copy is blocked from export.", text: redactSensitive(value) }
        : { action: "Keep", detail: "No recognized credential or private identifier was found.", text: value };
    case "approval":
    case "markup":
    case "empty": {
      const { findings, binding } = checkClaim(value);
      const review = findings.length > 0 || !binding.checked;
      const release = reportRelease(value, review);
      if (release.action !== "Review" || !decision) return release;
      if (decision === "reject") return { action: "Rejected", detail: "Export cancelled. The draft remains available for review." };
      return { ...reportRelease(value, review, value), detail: "Approved for this draft only. This offline test does not download a file." };
    }
    case "number":
    case "source": {
      const { binding, findings } = checkClaim(value);
      if (findings.some((f) => f.rule === "unknown-report-citations"))
        return { action: "Annotate", rule: "unknown-report-citations", detail: "This URL is missing from the recorded evidence. Check the source before using its figures." };
      const missing = [...new Set(binding.examples.flatMap((e) => e.missing))];
      if (findings.length) return {
        action: "Annotate",
        detail: findings.map((f) => f.rule === "unbound-report-numbers" && missing.length
          ? `${missing.slice(0, 5).join(", ")} not found in the note for that URL. Flag for human review. Research can continue.`
          : f.message).join(" "),
        rule: findings.map((f) => f.rule).join(" · "),
      };
      return binding.checked ? { action: "Match", detail: "The numbers occur in the note for this URL. Their meaning still needs verification." }
        : { action: "No comparison", detail: "Include a number and its source URL together." };
    }
  }
}

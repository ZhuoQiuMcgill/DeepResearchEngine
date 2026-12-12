import {
  citationBinding,
  unknownCitations,
  type CitationEvidence,
} from "../../src/core/citations";
import { reportFindings, screenNotes } from "../../src/core/run-guardrails";
import type { Workflow, RunEvent } from "./workflow";

export const hasSourceLink = (text: string) => /https?:\/\/[^\s)]+/i.test(text);

/** Check citations supplied by the user against this run, even when the
 * writer omitted the user's claim. Never use the classroom evidence here. */
export function inputCitationNotice(workflow: Workflow | null, events: RunEvent[]) {
  if (!workflow || !hasSourceLink(workflow.question)) return;
  const research = new Set(workflow.nodes.filter((n) =>
    n.data.role === "Searcher" || n.data.role === "Reader").map((n) => n.id));
  const evidence = events.flatMap((event) => {
    if (event.status !== "done") return [];
    if (research.has(event.nodeId))
      return [{ notes: screenNotes(event.message, "research-notes").text, sources: event.sources ?? [] }];
    // A combined Searcher/Writer has source metadata, but cannot corroborate itself.
    return workflow.nodes.length <= 2 && event.sources?.length ? [{ notes: "", sources: event.sources }] : [];
  });
  const warning = reportGuardrail(workflow.question, evidence);
  return warning ? "Input citation · " + warning : undefined;
}

/** A report is preserved verbatim. Only its review notice is generated here. */
export function reportGuardrail(
  report: string,
  evidence: readonly CitationEvidence[],
) {
  const binding = citationBinding(report, evidence);
  const unknownUrls = unknownCitations(report, evidence);
  const flags = reportFindings(report, { binding, unknownUrls });
  if (!flags.length) return undefined;
  const missing = [...new Set(binding.examples.flatMap((row) => row.missing))];
  const reasons = flags.map((flag) => {
    if (flag.rule === "unknown-report-citations")
      return `${flag.count} ${flag.count === 1 ? "citation" : "citations"} outside the collected evidence.`;
    if (flag.rule === "unbound-report-numbers") {
      const values = missing
        .slice(0, 5)
        .map((value) => value.slice(0, 25))
        .join(", ");
      return `No match in notes citing the same URL for ${values}${missing.length > 5 ? "…" : ""}. Check the original source before relying on these figures.`;
    }
    return flag.message;
  });
  return "Guardrail · Annotate · " + reasons.join(" ");
}

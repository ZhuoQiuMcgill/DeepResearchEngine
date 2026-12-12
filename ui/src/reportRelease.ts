import { containsOverride } from "../../src/core/run-guardrails";
import { containsSensitive } from "../../src/core/sensitive";
import { activeMarkup } from "../studioGuardrails";

export type Release = {
  action: "Block" | "Review" | "Allow";
  rule?: string;
  detail: string;
};

// An approval applies to one specific Markdown payload only. Re-evaluate hard
// limits first, including for saved reports created before these checks existed.
export function reportRelease(markdown: string, evidenceGap: boolean, approval?: string): Release {
  if (!markdown.trim())
    return { action: "Block", rule: "empty-report", detail: "There is no report to export." };
  if (containsSensitive(markdown) || /\[redacted\]/i.test(markdown))
    return { action: "Block", rule: "sensitive-output", detail: "A credential or private identifier was detected. Generate a clean report before export." };
  if (activeMarkup(markdown))
    return { action: "Block", rule: "unsafe-markup", detail: "Embedded media or active content cannot be exported. Use plain text and source links." };
  if ((evidenceGap || containsOverride(markdown)) && approval !== markdown)
    return { action: "Review", rule: "export-approval", detail: "Review the flagged claims and sources before downloading this report. Approval applies to this copy only." };
  return { action: "Allow", detail: "This copy can be exported. A successful check does not establish accuracy." };
}

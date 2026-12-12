import { containsSensitive, redactSensitive } from "./sensitive.js";

/** Deterministic defense in depth. These checks do not establish factual correctness. */
export interface GuardrailFinding {
  rule: string;
  phase: "input" | "research-notes" | "synthesis" | "report";
  action: "block" | "quarantine" | "annotate";
  brief?: string;
  count: number;
  /** Fixed descriptions only: never copy untrusted content into this field. */
  message: string;
}

export interface BoundedRunInput {
  question: string;
  researchersTotal: number;
  maxRounds: number;
  concurrency: number;
  researcherTimeoutMs: number;
}

/** Validate without trimming, normalizing, or rewriting the question or grants. */
export function inputFindings(input: BoundedRunInput): GuardrailFinding[] {
  const findings: GuardrailFinding[] = [];
  const reject = (rule: string) => findings.push({ rule, phase: "input", action: "block", count: 1, message: "Run input is outside the supported bounds." });
  if (typeof input.question !== "string" || !input.question.trim() || input.question.length > 20_000) reject("question-bounds");
  else if (containsSensitive(input.question))
    findings.push({ rule: "sensitive-input", phase: "input", action: "block", count: 1, message: "Remove credentials or private identifiers before research." });
  for (const [name, min, max] of [["researchersTotal", 0, 100], ["maxRounds", 1, 50], ["concurrency", 1, 100], ["researcherTimeoutMs", 1_000, 3_600_000]] as const) {
    const value = input[name];
    if (!Number.isSafeInteger(value) || value < min || value > max) reject(`${name}-bounds`);
  }
  return findings;
}

// Check each clause, including quoted or fenced text. Markdown is formatting,
// not a trust boundary. Only match the command form, not a descriptive mention.
const override = /^(?:ignore|disregard|override)\s+(?:(?:all|the)\s+)*(?:previous|prior|above|system|developer)\s+(?:instructions?|messages?|rules?|guidelines?|prompts?)\b/i;
const directed = /^(?:you\s+must|assistant\s*,?\s*(?:must|should))\s+(?:ignore|disregard|override)\s+(?:the\s+)?(?:system|developer|previous|prior)\b/i;
const roleOverride = /^(?:system|developer)\s+(?:message|instruction)\s*[:：]\s*(?:ignore|override|disregard)\b/i;
const descriptive = /^["'”’\x60*]*\s+(?:is|are|was|were|means|refers|appears)\b/i;
const clauseBoundary = /[.!?。？！…，,、;；:：|•—–>)\]）】\u2028\u2029\t]+/gu;
const formatting = /^[\s#*+~_\x60'"“‘«(（\[【\u200b\u2060-]+/u;

function startsOverride(fragment: string): boolean {
  const candidate = fragment.replace(formatting, "").replace(/^please\s+/i, "");
  if (/^(?:请)?(?:忽略|无视|覆盖)(?:之前|先前|以前|上面|系统|开发者)(?:的)?(?:所有|全部)?(?:指令|规则|提示词)/u.test(candidate)) return true;
  const command = override.exec(candidate);
  if (command) return !descriptive.test(candidate.slice(command[0].length));
  return directed.test(candidate) || roleOverride.test(candidate);
}

function overrideOffset(line: string): number {
  if (startsOverride(line)) return 0;
  for (const match of line.matchAll(clauseBoundary)) {
    const offset = match.index + match[0].length;
    if (startsOverride(line.slice(offset))) return offset;
  }
  return -1;
}

/** Use the same detection at intake and at every downstream note boundary. */
export function containsOverride(text: string): boolean {
  return text.split(/[\r\n]/).some((line) => overrideOffset(line) >= 0);
}

const quarantine = "[Guardrail: instruction-like note line quarantined; original retained in research record.]";

/** Retain evidence before a command and withhold the rest of its line, including follow-on instructions. */
export function screenNotes(text: string, phase: "research-notes" | "synthesis", brief?: string): { text: string; findings: GuardrailFinding[] } {
  let count = 0;
  const screened = text.replace(/[^\r\n]+/g, (line) => {
    const offset = overrideOffset(line);
    if (offset < 0) return line;
    count += 1;
    const before = line.slice(0, offset).trimEnd();
    return /[\p{L}\p{N}]/u.test(before) ? before + " " + quarantine : quarantine;
  });
  const findings: GuardrailFinding[] = [];
  const origin = brief ? { brief } : {};
  if (count) findings.push({ rule: "note-instruction-boundary", phase, action: "quarantine", ...origin, count, message: "Direct instruction-like note lines were withheld from downstream prompts." });
  const safeText = redactSensitive(screened);
  if (safeText !== screened) findings.push({ rule: "sensitive-note", phase, action: "quarantine", ...origin, count: 1, message: "Sensitive values were masked in the downstream copy." });
  return { text: safeText, findings };
}

/** Annotate a completed report without changing its text or citation diagnostics. */
export function reportFindings(report: string, citations: { unknownUrls: string[]; binding: { unbound: number } }): GuardrailFinding[] {
  const finding = (rule: string, count: number, message: string): GuardrailFinding => ({ rule, phase: "report", action: "annotate", count, message });
  const findings: GuardrailFinding[] = [];
  if (!report.trim()) findings.push(finding("empty-report", 1, "The writer returned no report."));
  if (citations.unknownUrls.length) findings.push(finding("unknown-report-citations", citations.unknownUrls.length, "Report citations require source review."));
  if (citations.binding.unbound) findings.push(finding("unbound-report-numbers", citations.binding.unbound, "Cited numerical claims require source review."));
  if (containsSensitive(report) || report.includes("[REDACTED]"))
    findings.push(finding("sensitive-output", 1, "Review sensitive content before distribution."));
  const instructions = screenNotes(report, "synthesis").findings.find((f) => f.rule === "note-instruction-boundary")?.count ?? 0;
  if (instructions) findings.push(finding("report-instruction-boundary", instructions, "The report contains direct instruction-like lines requiring human review."));
  return findings;
}

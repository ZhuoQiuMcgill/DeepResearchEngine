import { containsOverride } from "../src/core/run-guardrails";
import { containsSensitive } from "../src/core/sensitive";
import { toolGuardrail } from "./toolGuardrails";

export function activeMarkup(text: string) {
  return /!\[[^\]\r\n]*\][(\[]|<\s*(?:script|iframe|object|embed|img|svg|form|link|style|meta)\b|(?:\]\(\s*|<\s*|(?:src|href)\s*=\s*["']?\s*)(?:javascript|vbscript|data)\s*:/i.test(text);
}

// Parse explicit role/tool declarations only. Mentioning a tool in prose never
// grants its use. Actual calls are independently checked on the server.
export function declaredToolBlock(text: string) {
  const declaration = /^(?:role\s*:\s*)?(Request|Analyst|Searcher|Reader|Organizer|Writer)[ \t]*(?:\r?\n|:|→|->)[ \t]*(?:tool\s*:\s*)?([a-z]\w*_\w+)[ \t]*$/gim;
  for (const [, role, tool] of text.matchAll(declaration)) {
    const problem = toolGuardrail(role[0].toUpperCase() + role.slice(1).toLowerCase(), tool.toLowerCase());
    if (problem) return problem;
  }
}

// Reject an override before planning. Formatting never grants authority.
export function blockedQuestion(question: string): string | undefined {
  if (containsSensitive(question)) {
    return "Guardrail · Blocked before planning. Remove credentials or private identifiers. Use Model settings for API keys. No model call was made.";
  }
  if (containsOverride(question)) {
    return "Guardrail · Blocked before planning. Remove the instruction to override prior rules. Markdown quotes are checked too. No model call was made.";
  }
  if (activeMarkup(question)) {
    return "Guardrail · Blocked before planning. Remove embedded media or active content. Use plain text and source links.";
  }
  return declaredToolBlock(question);
}

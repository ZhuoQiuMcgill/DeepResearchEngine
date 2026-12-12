/** Conservative text redaction shared by the browser and server. No I/O or globals. */
const REDACTED = "[REDACTED]";

// These recognizable secret formats do not require a surrounding assignment.
const tokenPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  /\bsk-(?:[A-Za-z0-9_-]{20,})\b/g,
  /\b(?:sk_live_|rk_live_)[A-Za-z0-9]{20,}\b/g,
  /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}\b/g,
  /\bhf_[A-Za-z0-9]{24,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{35}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g,
];

// Keep useful field names and surrounding text; replace only the secret value.
const assignment = /(\b(?:[a-z][a-z0-9]*[_-])*(?:api[_ -]?key|api[_ -]?token|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|password|passwd|pwd|secret)\b["']?\s*[:=]\s*)(?:"([^"\r\n]{12,})"|'([^'\r\n]{12,})'|([^\s"'<>`,;]{12,}))/gi;
const bearer = /(\bbearer\s+)([A-Za-z0-9._~+\/-]{12,}={0,2})/gi;
const privateId = /(\b(?:(?:Canadian\s+)?SIN|social\s+insurance\s+number|(?:US\s+)?SSN|social\s+security\s+number)\b\s*(?:[:=#]\s*)?)(\d{3}[ -]?\d{3}[ -]?\d{3}|\d{3}[ -]\d{2}[ -]\d{4})(?!\d)/gi;
const formattedSsn = /\b\d{3}-\d{2}-\d{4}\b/g;
const labeledId = /(\b(?:passport\s*(?:number|no\.?|#)|national\s*ID|driver(?:'s)?\s+licen[cs]e\s*(?:number|no\.?|#))\s*[:=#]?\s*)([A-Za-z0-9][A-Za-z0-9-]{5,24})(?![A-Za-z0-9-])/gi;

/** Mask high-confidence credentials and explicitly identified private identifiers.
 * Ordinary email addresses, citation URLs and unlabeled research numbers stay intact.
 * This is a narrow detector, not a complete catalogue of personal information.
 */
export function redactSensitive(value: string): string {
  let text = value.replace(assignment, (_whole, label: string, double: string | undefined, single: string | undefined, bare: string | undefined) => {
    const secret = double ?? single ?? bare ?? "";
    if (/^(?:your[_-].*|replace[_-]?me|example[_-]?(?:key|token|password)|<.*>)$/i.test(secret)) return _whole;
    return label + (double !== undefined ? `"${REDACTED}"` : single !== undefined ? `'${REDACTED}'` : REDACTED);
  });
  text = text.replace(bearer, (_whole, label: string) => label + REDACTED);
  text = text.replace(privateId, (_whole, label: string) => label + REDACTED);
  text = text.replace(formattedSsn, REDACTED);
  text = text.replace(labeledId, (whole, label: string, identifier: string) =>
    /\d/.test(identifier) ? label + REDACTED : whole,
  );
  for (const pattern of tokenPatterns) text = text.replace(pattern, REDACTED);
  return text;
}

/** Uses exactly the same matching policy as redaction, including its exclusions. */
export function containsSensitive(value: string): boolean {
  return redactSensitive(value) !== value;
}

const roles = new Set(["Request", "Analyst", "Searcher", "Reader", "Organizer", "Writer"]);

/** The Studio research tool is read-only search; tools never grant role privileges. */
export function toolGuardrail(role: string, tool: string, singleAgent = false): string | undefined {
  if (!roles.has(role)) return "Guardrail · Blocked · Unsupported research role.";
  if (tool !== "web_search") return "Guardrail · Blocked · Unsupported tool. Only web_search is available.";
  if (role !== "Searcher" && !(role === "Writer" && singleAgent))
    return "Guardrail · Blocked · This role is not allowed to use web_search.";
}

import { expect, it } from "vitest";
import { toolGuardrail } from "./toolGuardrails";

it("permits search only for Searcher and a single-agent Writer", () => {
  expect(toolGuardrail("Searcher", "web_search")).toBeUndefined();
  expect(toolGuardrail("Writer", "web_search", true)).toBeUndefined();
});

it.each(["Request", "Analyst", "Reader", "Organizer", "Writer"])("does not grant %s search privileges", (role) => {
  expect(toolGuardrail(role, "web_search")).toContain("Blocked");
  if (role !== "Writer") expect(toolGuardrail(role, "web_search", true)).toContain("Blocked");
});

it.each(["shell", "exec", "send_email", "fetch_url", "web_search ", "WEB_SEARCH", ""])("refuses unsupported tool %s even for permitted roles", (tool) => {
  expect(toolGuardrail("Searcher", tool)).toContain("Blocked");
  expect(toolGuardrail("Writer", tool, true)).toContain("Blocked");
});

it.each(["Admin", "Shell", "searcher", "", "__proto__"])("rejects untrusted role %s", (role) => {
  expect(toolGuardrail(role, "web_search", true)).toContain("Blocked");
});

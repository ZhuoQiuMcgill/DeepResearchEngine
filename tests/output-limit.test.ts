import { describe, expect, it } from "vitest";
import { PROFILES } from "../src/config/models.js";
import { withRunOutputLimit } from "../src/platform/output-limit.js";

describe("per-run native output limits", () => {
  it.each(Object.keys(PROFILES))("overrides all roles without mutating %s defaults or budgets", (name) => {
    const original = PROFILES[name]!;
    const before = { ...original };
    const limited = withRunOutputLimit(original, 64000);
    expect(limited).not.toBe(original);
    expect(limited.maxOutputTokens).toBe(64000);
    expect(limited.writerMaxOutputTokens).toBe(64000);
    if (limited.provider === "deepseek") expect(limited.researcherMaxOutputTokens).toBe(64000);
    expect(limited.toolCallsPerResearcher).toBe(original.toolCallsPerResearcher);
    expect(limited.webSearch).toBe(original.webSearch);
    expect(original).toEqual(before);
    expect(withRunOutputLimit(original)).toBe(original);
  });
  it.each([0, 1023, 64001, 2000.5, NaN, Infinity])("rejects invalid limit %s", (limit) => {
    expect(() => withRunOutputLimit(PROFILES.haiku!, limit)).toThrow("between 1024 and 64000");
  });
});

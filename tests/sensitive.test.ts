import { describe, expect, it } from "vitest";
import { containsSensitive, redactSensitive } from "../src/core/sensitive.js";

// All credentials and identifiers below are synthetic fixtures, never live values.
describe("browser-safe sensitive text redaction", () => {
  it.each([
    "API_KEY=demo_private_1234567890",
    'OPENAI_API_KEY="synthetic_private_value_12345"',
    "password='synthetic long password'",
    "access_token: synthetic_access_1234567890",
    '"client_secret": "synthetic_client_123456789"',
    "Authorization: Bearer synthetic_bearer_1234567890",
    ...["sk-proj-", "sk-ant-api03-", "ghp_"].map((prefix) => prefix + "synthetic" + "X".repeat(24)),
    "github_pat_synthetic_token_123456789012345",
    "hf_syntheticToken12345678901234567890",
    "xoxb-synthetic-token-12345678901234567890",
    "AKIA" + "S".repeat(16),
    "AIza" + "S".repeat(35),
    "sk_live_" + "S".repeat(24),
    "eyJsyntheticHeader.abcdefghijklmnop.abcdefghijklmnop",
    ["-----BEGIN", "PRIVATE KEY-----\nSYNTHETIC KEY MATERIAL\n-----END PRIVATE KEY-----"].join(" "),
    "Canadian SIN: 123 456 789",
    "SIN=123456789",
    "Social Insurance Number: 123-456-789",
    "US SSN: 123-45-6789",
    "Social security number: 123456789",
    "Private record 123-45-6789",
    "Passport number: SYN1234567",
    "National ID: SYN1234567",
    "Driver's licence number: SYN1234567",
  ])("detects and masks synthetic sensitive input (%#)", (value) => {
    expect(containsSensitive(value)).toBe(true);
    expect(redactSensitive(value)).toContain("[REDACTED]");
    expect(redactSensitive(value)).not.toBe(value);
    expect(containsSensitive(redactSensitive(value))).toBe(false);
  });

  it("preserves facts and field labels while replacing multiple sensitive values", () => {
    const input = "The lab tested 100 samples. API_KEY=demo_private_1234567890; Canadian SIN: 123 456 789. See https://example.org/paper and author@example.org.";
    expect(redactSensitive(input)).toBe("The lab tested 100 samples. API_KEY=[REDACTED]; Canadian SIN: [REDACTED]. See https://example.org/paper and author@example.org.");
  });

  it.each([
    "", "[REDACTED]", "API_KEY=[REDACTED]", "password=example", "secret=short",
    "API_KEY=your_api_key_here", "password=example_password", "client_secret=REPLACE_ME",
    "The lab tested 100 samples; revenue was $123,456,789 in 2025.",
    "Use a 123456789 item identifier and 1003 numeric units from 36 runs.",
    "The SIN is a mathematical sine function here, not a private number.",
    "Passport number: EXAMPLE", "National ID: research",
    "Read https://example.org/paper?id=123456789 and contact author@example.org.",
    "key: environmental-design-method", "token=research-context-window", "Bearer token",
  ])("leaves ordinary research, citations and illustrative short values unchanged (%#)", (value) => {
    expect(containsSensitive(value)).toBe(false);
    expect(redactSensitive(value)).toBe(value);
  });

  it("keeps detection and redaction consistent across repeated calls", () => {
    const privateText = "API_KEY=demo_private_1234567890";
    for (const value of [privateText, "Ordinary source https://example.org", privateText]) {
      expect(containsSensitive(value)).toBe(redactSensitive(value) !== value);
    }
  });
});

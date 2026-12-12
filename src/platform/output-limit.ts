import type { ModelProfile } from "../config/models.js";

/** Copy only when a run explicitly overrides output limits. Shared CLI profiles stay intact. */
export function withRunOutputLimit(profile: ModelProfile, limit?: number): ModelProfile {
  if (limit === undefined) return profile;
  if (!Number.isInteger(limit) || limit < 1024 || limit > 64000)
    throw new Error("Output limit must be an integer between 1024 and 64000 tokens.");
  return {
    ...profile,
    maxOutputTokens: limit,
    writerMaxOutputTokens: limit,
    ...(profile.provider === "deepseek" ? { researcherMaxOutputTokens: limit } : {}),
  };
}

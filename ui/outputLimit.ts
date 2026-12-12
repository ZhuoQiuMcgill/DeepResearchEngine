// Decimal token counts, matching provider request bodies and the displayed 64K.
export const DEFAULT_OUTPUT_TOKENS = 64_000;
export const MAX_OUTPUT_TOKENS = 64_000;
export const MIN_OUTPUT_TOKENS = 1_024;

export function isOutputLimit(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_OUTPUT_TOKENS &&
    value <= MAX_OUTPUT_TOKENS
  );
}

/** Default researcher concurrency for interactive research runs. */
export function strategyConcurrency(strategy: string): number {
  return strategy === "baseline" ? 6 : 4;
}

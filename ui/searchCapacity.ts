import { strategyConcurrency } from "../src/platform/search-capacity";
import type { StudioStrategy } from "./studioStrategy";
export { strategyConcurrency };

// Studio counts all agents. The cap only applies to ready, independent searches.
export function searchCapacity(strategy: StudioStrategy, agentBudget?: number) {
  const ceiling = strategyConcurrency(strategy);
  if (agentBudget === undefined) return ceiling;
  // Reserve a planner and a writer, except for compact one- and two-agent runs.
  return Math.min(ceiling, Math.max(1, agentBudget - 2));
}

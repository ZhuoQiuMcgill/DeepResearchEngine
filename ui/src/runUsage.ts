import type { ModelProfileId } from "./aiPlanner";
import type { RunEvent } from "./workflow";

export type UsageRoute = {
  profile?: ModelProfileId;
  keySource?: "Environment key" | "Saved account" | "Session key";
  apiSearch?: boolean;
};

// Use the run's final node snapshots, never the server-wide counters or the
// currently selected model. Failed calls can have no saved token counts.
export function runUsage(events: RunEvent[], route: UsageRoute) {
  const latest = new Map(events.map((e) => [e.nodeId, e]));
  const engines = new Set<string>();
  let input: number | null = null;
  let output: number | null = null;
  let measured = 0;
  for (const event of latest.values()) {
    if (event.status !== "done") continue;
    const engine = event.performance?.runtime?.engine;
    if (engine) engines.add(engine);
    const metrics = event.performance?.metrics;
    if (!metrics) continue;
    const { inputTokens, outputTokens } = metrics;
    const validIn =
      inputTokens != null &&
      Number.isSafeInteger(inputTokens) &&
      inputTokens >= 0;
    const validOut =
      outputTokens != null &&
      Number.isSafeInteger(outputTokens) &&
      outputTokens >= 0;
    if (validIn) input = (input ?? 0) + inputTokens;
    if (validOut) output = (output ?? 0) + outputTokens;
    if (validIn && validOut) measured++;
  }
  const engine = [...engines].join(" / ");
  const source =
    route.profile === "api"
      ? [engine ? engine + " API" : "API", route.keySource]
          .filter(Boolean)
          .join(" · ")
      : route.profile === "local"
        ? route.apiSearch
          ? "Local model · API search"
          : "Local model"
        : engine || "Route unrecorded";
  const counts =
    input === null && output === null
      ? "Token counts unavailable"
      : `${input?.toLocaleString() ?? "—"} in · ${output?.toLocaleString() ?? "—"} out`;
  return { source, input, output, measured, steps: latest.size, counts };
}

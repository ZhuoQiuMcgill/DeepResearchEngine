import type { ResearchNode, RunEvent } from "./workflow";

export function runPlanRows(
  nodes: ResearchNode[],
  events: RunEvent[],
  stopped: boolean,
) {
  const latest = new Map(events.map((event) => [event.nodeId, event.status]));
  const rows = nodes
    .filter((node) => node.id !== "@plan")
    .map((node) => {
      const state = latest.get(node.id);
      const status =
        state === "done"
          ? "Complete"
          : state === "failed"
            ? "Failed"
            : stopped
              ? state
                ? "Stopped"
                : "Not run"
              : state === "running"
                ? "Running"
                : "Queued";
      return { node, status, extra: /^@(follow-up|manual)-/.test(node.id) };
    });
  return {
    original: rows.filter((row) => !row.extra),
    added: rows.filter((row) => row.extra),
  };
}

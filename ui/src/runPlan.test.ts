import { expect, it } from "vitest";
import { runPlanRows } from "./runPlan";
import { createNode, type RunEvent } from "./workflow";

const nodes = [
  createNode("Request", "@plan", 0, 0),
  createNode("Searcher", "s", 0, 0),
  createNode("Writer", "w", 0, 0),
  createNode("Analyst", "@follow-up-review", 0, 0),
  createNode("Searcher", "@follow-up-1", 0, 0),
  createNode("Searcher", "@manual-1", 0, 0),
];
function event(nodeId: string, status: RunEvent["status"]): RunEvent {
  return {
    id: nodeId + status,
    nodeId,
    status,
    label: nodeId,
    message: "",
    time: "",
  };
}

it("retains the approved task order and unseen writer while showing additions separately", () => {
  const { original, added } = runPlanRows(
    nodes,
    [
      event("s", "running"),
      event("s", "done"),
      event("@follow-up-review", "running"),
    ],
    false,
  );
  expect(original.map(({ node, status }) => [node.id, status])).toEqual([
    ["s", "Complete"],
    ["w", "Queued"],
  ]);
  expect(added.map(({ node }) => node.id)).toEqual([
    "@follow-up-review",
    "@follow-up-1",
    "@manual-1",
  ]);
  expect(added[0].status).toBe("Running");
});

it("distinguishes a failed or stopped step from a task that never started", () => {
  for (const [status, label] of [
    ["failed", "Failed"],
    ["idle", "Stopped"],
  ] as const) {
    expect(
      runPlanRows(nodes, [event("s", status)], true).original.map(
        (row) => row.status,
      ),
    ).toEqual([label, "Not run"]);
  }
});

it("includes the one-agent report in a compact run with no planner", () => {
  expect(
    runPlanRows([nodes[2]], [event("w", "done")], false).original[0].status,
  ).toBe("Complete");
});

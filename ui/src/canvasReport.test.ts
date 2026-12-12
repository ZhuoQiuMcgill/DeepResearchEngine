import { expect, it } from "vitest";
import { canvasReports, checkCanvasReport } from "./canvasReport";
import { createNode, type RunEvent, type Workflow } from "./workflow";

const workflow: Workflow = {
  version: 1,
  title: "EBD research",
  question: "Which policy changed?",
  nodes: [
    createNode("Searcher", "source", 0, 0),
    createNode("Writer", "report", 0, 0),
  ],
  edges: [{ id: "source>report", source: "source", target: "report" }],
};

function event(
  nodeId: string,
  message: string,
  sources?: RunEvent["sources"],
): RunEvent {
  return {
    id: nodeId,
    nodeId,
    label: nodeId,
    status: "done",
    time: "2026-01-01T00:00:00Z",
    message,
    sources,
  };
}

it("matches final report links against structured retrieval, including URL fragments and parentheses", () => {
  const source = event("source", "Notes collected.", [
    { title: "Policy", url: "https://example.org/Policy_(revised)" },
  ]);
  const report = event(
    "report",
    "The [revised policy](https://example.org/Policy_(revised)#effective) supersedes earlier dates.",
  );
  expect(canvasReports(workflow, [source, report])).toEqual([report]);
  expect(
    checkCanvasReport(workflow, [source, report]).map(({ status }) => status),
  ).toEqual(["Pass", "Pass", "Pass"]);
});

it("flags an untraced citation and marks source-free historical runs unavailable", () => {
  const report = event(
    "report",
    "See [this notice](https://example.com/unrecorded).",
  );
  const source = event("source", "Notes collected.", [
    { title: "Policy", url: "https://example.org/policy" },
  ]);
  expect(checkCanvasReport(workflow, [source, report]).at(-1)?.status).toBe(
    "Needs review",
  );
  expect(checkCanvasReport(workflow, [report]).at(-1)?.status).toBe(
    "Unavailable",
  );
});

it("requests review when the Writer declares non-access even if a URL was recorded", () => {
  const source = event("source", "A search snippet.", [{ title: "Policy", url: "https://example.org/policy" }]);
  const report = event("report", "**Cited but Not Accessed:** [Policy](https://example.org/policy)");
  const trace = checkCanvasReport(workflow, [source, report]).at(-1);
  expect(trace?.status).toBe("Needs review");
  expect(trace?.detail).toContain("not accessed");
});

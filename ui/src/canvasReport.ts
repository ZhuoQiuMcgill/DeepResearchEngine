import type { RunEvent, Workflow } from "./workflow";
import { cleanUrl } from "../../src/core/urls";

function finalWriters(workflow: Workflow | null) {
  const upstream = new Set(workflow?.edges.map(({ source }) => source));
  return (
    workflow?.nodes.filter(
      ({ id, data }) => data.role === "Writer" && !upstream.has(id),
    ) ?? []
  );
}

export function canvasReports(workflow: Workflow | null, events: RunEvent[]) {
  return finalWriters(workflow).flatMap(({ id }) => {
    const latest = events.findLast((event) => event.nodeId === id);
    return latest?.status === "done" && latest.message.trim() ? [latest] : [];
  });
}

export function sourceUrl(raw: string) {
  try {
    const url = new URL(cleanUrl(raw));
    if (!["http:", "https:"].includes(url.protocol)) return undefined;
    url.hash = "";
    return url.href;
  } catch {
    return undefined;
  }
}

// A URL in generated prose is not a retrieval record. Use the same structured
// source data for visible link markers and for the report citation trace.
export function recordedSourceUrls(events: RunEvent[]) {
  const recorded = new Set<string>();
  for (const event of events) {
    if (event.status !== "done") continue;
    for (const source of event.sources ?? []) {
      const url = sourceUrl(source.url);
      if (url) recorded.add(url);
    }
  }
  return recorded;
}

export const accessDisclaimer = /\b(?:cited\s+(?:but\s+)?(?:not|never)\s+(?:directly\s+)?(?:accessed|retrieved|opened)|not\s+(?:directly\s+)?accessed)\b|未(?:直接)?(?:访问|读取)/i;

function linksIn(markdown: string) {
  return (markdown.match(/https?:\/\/[^\s<>"\]]+/g) || []).flatMap((match) => {
    let raw = match.replace(/[.,;:!?]+$/, "");
    const parentheses = (count: RegExp) => (raw.match(count) || []).length;
    while (raw.endsWith(")") && parentheses(/\)/g) > parentheses(/\(/g)) {
      raw = raw.slice(0, -1);
    }
    const url = sourceUrl(raw);
    return url ? [url] : [];
  });
}

export type CanvasReportCheck = {
  label: string;
  status: "Pass" | "Needs review" | "Unavailable";
  detail: string;
};

export function checkCanvasReport(
  workflow: Workflow | null,
  events: RunEvent[],
): CanvasReportCheck[] {
  const reports = canvasReports(workflow, events);
  const writerCount = finalWriters(workflow).length;
  const inputs = recordedSourceUrls(events);
  const accessGap = reports.some(({ message }) =>
    message.split(/\r?\n/).some((line) => accessDisclaimer.test(line) && /https?:\/\//i.test(line)),
  );
  const cited = new Set(reports.flatMap(({ message }) => linksIn(message)));
  const unmatched = [...cited].filter((url) => !inputs.has(url));
  return [
    {
      label: "Writer output",
      status:
        writerCount === 0
          ? "Unavailable"
          : reports.length === writerCount
            ? "Pass"
            : "Needs review",
      detail: `${reports.length} of ${writerCount} final writers returned a report.`,
    },
    {
      label: "Retrieved sources",
      status: inputs.size ? "Pass" : "Unavailable",
      detail: inputs.size
        ? `${inputs.size} distinct web sources recorded for the run.`
        : "Structured source links are available after a search task succeeds.",
    },
    {
      label: "Report citation trace",
      status:
        !reports.length || !inputs.size
          ? "Unavailable"
          : cited.size && !unmatched.length && !accessGap
            ? "Pass"
            : "Needs review",
      detail:
        !reports.length || !inputs.size
          ? "A report and its recorded sources are required."
          : cited.size
            ? `${cited.size - unmatched.length} of ${cited.size} distinct report links match the retrieved sources.` +
              (accessGap ? " The report also identifies a source as not accessed. Check the original." : "")
            : "The report has no web links to trace to retrieved sources.",
    },
  ];
}

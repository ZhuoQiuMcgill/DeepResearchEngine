import type { RunEvent, Status } from "./workflow";

export type InspectorStatus = Status | "stopped";

export function inspectorStatus(
  event: Pick<RunEvent, "status" | "message">,
): InspectorStatus {
  return event.status === "idle" && event.message.trim() === "Research stopped."
    ? "stopped"
    : event.status;
}

/** One wall-clock scale for every task, including time spent paused. */
export function inspectorTimeline(
  events: RunEvent[],
  live: boolean,
  now: number,
) {
  const grouped = new Map<string, RunEvent[]>();
  const ordered = [...events].sort((a, b) => {
    const first = Date.parse(a.time);
    const second = Date.parse(b.time);
    return Number.isFinite(first) && Number.isFinite(second)
      ? first - second
      : 0;
  });
  for (const event of ordered) {
    const logs = grouped.get(event.nodeId) ?? [];
    logs.push(event);
    grouped.set(event.nodeId, logs);
  }
  const times = ordered
    .map((event) => Date.parse(event.time))
    .filter(Number.isFinite);
  const start = times.length ? Math.min(...times) : 0;
  const recordedEnd = times.length ? Math.max(...times) : start;
  const growing =
    live &&
    [...grouped.values()].some(
      (logs) => inspectorStatus(logs.at(-1)!) === "running",
    );
  const end =
    growing && Number.isFinite(now) ? Math.max(recordedEnd, now) : recordedEnd;
  const span = Math.max(0, end - start);
  const groups = [...grouped.entries()].map(([id, logs]) => {
    const first = logs[0];
    const last = logs.at(-1)!;
    const status = inspectorStatus(last);
    const validTimes = logs
      .map((event) => Date.parse(event.time))
      .filter(Number.isFinite);
    const began = validTimes[0] ?? start;
    const ended =
      status === "running" && growing ? end : (validTimes.at(-1) ?? began);
    const duration = Math.max(0, ended - began);
    return {
      id,
      logs,
      first,
      last,
      status,
      start: began,
      end: ended,
      duration,
      left: span
        ? Math.max(0, Math.min(100, ((began - start) / span) * 100))
        : 0,
      width: span ? Math.max(0, Math.min(100, (duration / span) * 100)) : 0,
    };
  });
  return { start, end, span, growing, groups };
}

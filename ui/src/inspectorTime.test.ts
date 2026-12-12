import { describe, expect, it } from "vitest";
import type { RunEvent, Status } from "./workflow";
import { inspectorStatus, inspectorTimeline } from "./inspectorTime";

const origin = Date.parse("2026-12-11T10:00:00Z");
const event = (
  nodeId: string,
  seconds: number,
  status: Status,
  message = "",
): RunEvent => ({
  id: `${nodeId}-${seconds}-${status}`,
  nodeId,
  label: nodeId,
  status,
  message,
  time: new Date(origin + seconds * 1000).toISOString(),
});

describe("inspector wall-time scale", () => {
  it("aligns overlapping tasks to the same start and total", () => {
    const timeline = inspectorTimeline(
      [
        event("a", 0, "running"),
        event("b", 5, "running"),
        event("a", 10, "done"),
        event("b", 20, "done"),
      ],
      false,
      origin + 900_000,
    );
    expect(timeline.span).toBe(20_000);
    expect(timeline.groups.map(({ left, width }) => [left, width])).toEqual([
      [0, 50],
      [25, 75],
    ]);
  });

  it("grows only running work, leaving finished task durations unchanged", () => {
    const timeline = inspectorTimeline(
      [
        event("a", 0, "running"),
        event("a", 10, "done"),
        event("b", 10, "running"),
      ],
      true,
      origin + 40_000,
    );
    expect(timeline.span).toBe(40_000);
    expect(
      timeline.groups.map(({ duration, left, width }) => [
        duration,
        left,
        width,
      ]),
    ).toEqual([
      [10_000, 0, 25],
      [30_000, 25, 75],
    ]);
  });

  it("counts pauses as wall time and freezes an old stopped run even when live is true", () => {
    const events = [
      event("a", 0, "running"),
      event("a", 120, "running", "Resumed"),
      event("a", 150, "idle", "Research stopped."),
    ];
    expect(inspectorStatus(events[2])).toBe("stopped");
    for (const live of [false, true]) {
      const timeline = inspectorTimeline(events, live, origin + 86_400_000);
      expect(timeline.growing).toBe(false);
      expect(timeline.span).toBe(150_000);
      expect(timeline.groups[0]).toMatchObject({
        status: "stopped",
        duration: 150_000,
        left: 0,
        width: 100,
      });
    }
  });

  it("keeps stopped work fixed while another task continues", () => {
    const timeline = inspectorTimeline(
      [
        event("a", 0, "running"),
        event("b", 5, "running"),
        event("a", 10, "idle", "Research stopped."),
      ],
      true,
      origin + 20_000,
    );
    expect(timeline.groups[0]).toMatchObject({
      status: "stopped",
      duration: 10_000,
      width: 50,
    });
    expect(timeline.groups[1]).toMatchObject({
      status: "running",
      duration: 15_000,
      left: 25,
      width: 75,
    });
    expect(inspectorStatus(event("queued", 0, "idle"))).toBe("idle");
  });

  it("orders recorded timestamps and never grows historical running work", () => {
    const timeline = inspectorTimeline(
      [
        event("a", 10, "done"),
        event("a", 0, "running"),
        event("b", 5, "running"),
      ],
      false,
      origin + 86_400_000,
    );
    expect(timeline.groups[0]).toMatchObject({
      status: "done",
      duration: 10_000,
    });
    expect(timeline.groups[1]).toMatchObject({
      status: "running",
      duration: 0,
      left: 50,
      width: 0,
    });
    expect(timeline.span).toBe(10_000);
  });

  it("handles empty, instantaneous and malformed recorded times without invalid geometry", () => {
    expect(inspectorTimeline([], true, origin).span).toBe(0);
    const instantaneous = inspectorTimeline(
      [event("a", 0, "done")],
      false,
      origin,
    );
    expect(instantaneous.groups[0]).toMatchObject({
      duration: 0,
      left: 0,
      width: 0,
    });
    const invalid = inspectorTimeline(
      [{ ...event("a", 0, "done"), time: "invalid" }],
      false,
      origin,
    );
    expect(invalid.groups[0]).toMatchObject({ duration: 0, left: 0, width: 0 });
  });
});

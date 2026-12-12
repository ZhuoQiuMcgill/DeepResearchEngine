import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  Activity,
  BookOpen,
  Check,
  CircleAlert,
  ClipboardList,
  Crosshair,
  FileText,
  GitBranch,
  Grip,
  Layers,
  LocateFixed,
  Maximize,
  Minus,
  Plus,
  Search,
  Square,
} from "lucide-react";
import type { ResearchNode, RunEvent, Workflow } from "./workflow";
import { boardLayout, cardHeight, cardWidth } from "./boardLayout";
import { StudioExamples } from "./StudioExamples";
import "./LiveWorkflow.css";

const roleIcons = {
  Request: ClipboardList,
  Searcher: Search,
  Reader: BookOpen,
  Analyst: GitBranch,
  Organizer: Layers,
  Writer: FileText,
};

type Props = {
  nodes: ResearchNode[];
  edges: Workflow["edges"];
  events: RunEvent[];
  selectedId?: string;
  onSelect: (id: string) => void;
  onFollow: () => void;
  onExample: (value: string) => void;
  strategy: "ebd" | "baseline";
  busy: boolean;
  stopped: boolean;
  showExamples: boolean;
  studioBudget?: number;
  guardrails?: boolean;
  onGuardrailsChange?: (enabled: boolean) => void;
};
function BoardIntro({
  strategy,
  onExample,
  showExamples,
  studioBudget,
  guardrails,
  onGuardrailsChange,
}: Pick<
  Props,
  | "strategy"
  | "onExample"
  | "showExamples"
  | "studioBudget"
  | "guardrails"
  | "onGuardrailsChange"
>) {
  return (
    <div className="board-intro">
      <svg
        viewBox="0 0 132 86"
        className="intro-art"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <g opacity=".5" strokeWidth="1.2">
          <path
            d="M8 47c17-3 12-21 26-23M104 62c15 2 13-13 23-13"
            strokeDasharray="2 5"
          />
          <path d="M12 26h8m-4-4v8m92-16h10m-5-5v10M28 63h6m-3-3v6" />
        </g>
        <g transform="rotate(-12 58 42)" strokeWidth="1.6">
          <rect
            x="34"
            y="15"
            width="46"
            height="54"
            rx="6"
            fill="var(--accent-soft)"
          />
          <path d="M42 26h21m-21 7h17" opacity=".65" />
        </g>
        <g transform="rotate(8 68 46)" strokeWidth="1.7">
          <rect
            x="48"
            y="15"
            width="46"
            height="55"
            rx="6"
            fill="var(--panel)"
          />
          <path d="M57 26h15m-15 8h26m-26 8h18m-18 8h14m-14 8h7" />
        </g>
        <circle
          cx="87"
          cy="52"
          r="14.5"
          strokeWidth="2.8"
          fill="var(--accent-soft)"
        />
        <path d="m98 63 12 12" strokeWidth="5" />
        <path d="M79 52a8 8 0 0 1 8-8" strokeWidth="2" />
      </svg>
      <h1>What would you like to research?</h1>
      <p>
        {strategy === "ebd"
          ? "Map constraints, investigate conflicts and trace the evidence."
          : "Break a question into tasks and synthesize the findings."}
      </p>
      {showExamples && (
        <StudioExamples
          onSelect={onExample}
          studioBudget={studioBudget}
          guardrails={guardrails}
          onGuardrailsChange={onGuardrailsChange}
        />
      )}
    </div>
  );
}

export function LiveWorkflow({
  nodes,
  edges,
  events,
  selectedId,
  onSelect,
  onFollow,
  onExample,
  strategy,
  busy,
  stopped,
  showExamples,
  studioBudget,
  guardrails,
  onGuardrailsChange,
}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    top: number;
    left: number;
  }>();
  const [zoom, setZoom] = useState(1);
  const autoZoom = useRef(true);
  const [follow, setFollow] = useState(true);
  const [dragging, setDragging] = useState(false);
  const graph = useMemo(() => boardLayout(nodes, edges), [nodes, edges]);
  const recent = new Map(events.map((event) => [event.nodeId, event]));
  const connections = graph.links
    .map((edge) => {
      const from = recent.get(edge.source);
      const to = recent.get(edge.target);
      const status =
        from?.status === "failed" ? "failed" : (to?.status ?? "idle");
      const primary = edge.source === selectedId || edge.target === selectedId;
      const weight =
        (primary ? 4 : 0) +
        (status === "running"
          ? 3
          : status === "failed"
            ? 2
            : status === "done"
              ? 1
              : 0);
      return { ...edge, status, primary, weight };
    })
    .sort((a, b) => a.weight - b.weight);
  const running = nodes.find((n) => recent.get(n.id)?.status === "running")?.id;
  // Fit small overflows while preserving readable nodes on long boards.
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !autoZoom.current) return;
    const fit = () => {
      if (!autoZoom.current || !el.clientWidth || !el.clientHeight) return;
      setZoom(
        Math.max(
          0.85,
          Math.min(
            1,
            el.clientWidth / graph.width,
            el.clientHeight / graph.height,
          ),
        ),
      );
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [graph.width, graph.height, nodes.length > 0]);
  const target = selectedId ?? running ?? events.at(-1)?.nodeId;
  const card = graph.cards.find((c) => c.node.id === target);
  function center(active = card) {
    const el = viewport.current;
    if (!el || !active) return;
    el.scrollTo({
      left: (active.left + cardWidth / 2) * zoom - el.clientWidth / 2,
      top: (active.top + cardHeight / 2) * zoom - el.clientHeight / 2,
      behavior: "instant",
    });
  }
  useLayoutEffect(() => {
    if (follow) center();
  }, [follow, target, card?.left, card?.top, zoom, graph.width, graph.height]);
  useEffect(() => {
    if (selectedId) {
      setFollow(false);
      center();
    } else setFollow(true);
  }, [selectedId]);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || (!follow && !selectedId)) return;
    const resize = new ResizeObserver(() => center());
    resize.observe(el);
    return () => resize.disconnect();
  }, [follow, target, selectedId, card?.left, card?.top, zoom]);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      setFollow(false);
      const horizontal = el.scrollWidth > el.clientWidth + 1;
      if (!horizontal || event.deltaX || event.shiftKey || !event.deltaY)
        return;
      const vertical = el.scrollHeight > el.clientHeight + 1;
      if (
        vertical &&
        ((event.deltaY > 0 &&
          el.scrollTop + el.clientHeight < el.scrollHeight - 1) ||
          (event.deltaY < 0 && el.scrollTop > 1))
      )
        return;
      event.preventDefault();
      el.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 20 : 1);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [nodes.length > 0]);
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (
      e.button !== 0 ||
      e.pointerType === "touch" ||
      (e.target as Element).closest("button")
    )
      return;
    const el = e.currentTarget;
    if (e.nativeEvent.offsetX >= el.clientWidth && e.target === el) return;
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      top: el.scrollTop,
      left: el.scrollLeft,
    };
    el.setPointerCapture(e.pointerId);
    setDragging(true);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const p = drag.current;
    if (!p || p.id !== e.pointerId) return;
    setFollow(false);
    e.currentTarget.scrollLeft = p.left + p.x - e.clientX;
    e.currentTarget.scrollTop = p.top + p.y - e.clientY;
  }
  const zoomTo = (n: number) => {
    autoZoom.current = false;
    const el = viewport.current;
    const value = Math.max(0.25, Math.min(1.6, n));
    if (el && !follow) {
      const left = (el.scrollLeft + el.clientWidth / 2) / zoom;
      const top = (el.scrollTop + el.clientHeight / 2) / zoom;
      requestAnimationFrame(() =>
        el.scrollTo(
          left * value - el.clientWidth / 2,
          top * value - el.clientHeight / 2,
        ),
      );
    }
    setZoom(value);
  };
  if (!nodes.length)
    return (
      <section className="workflow-space no-work" aria-label="Workflow">
        {busy ? (
          <div className="board-intro">
            <Activity size={28} />
            <p>Starting research…</p>
          </div>
        ) : (
          <BoardIntro
            strategy={strategy}
            onExample={onExample}
            showExamples={showExamples}
            studioBudget={studioBudget}
            guardrails={guardrails}
            onGuardrailsChange={onGuardrailsChange}
          />
        )}
      </section>
    );
  return (
    <section className="workflow-space" aria-label="Workflow">
      <div
        ref={viewport}
        className={"board-viewport" + (dragging ? " dragging" : "")}
        tabIndex={0}
        aria-label="Workflow canvas. Drag the background or scroll to pan."
        onPointerDown={begin}
        onPointerMove={move}
        onLostPointerCapture={() => {
          drag.current = undefined;
          setDragging(false);
        }}
        onTouchMove={() => setFollow(false)}
        onKeyDown={(e) => {
          if (e.key.startsWith("Arrow")) setFollow(false);
        }}
      >
        <div
          className="board-extent"
          style={{ width: graph.width * zoom, height: graph.height * zoom }}
        >
          <div
            className="board-sheet"
            style={{
              width: graph.width,
              height: graph.height,
              transform: "scale(" + zoom + ")",
            }}
          >
            <svg
              className="board-links"
              width={graph.width}
              height={graph.height}
              aria-hidden="true"
            >
              {connections.map((edge) => (
                <path
                  key={edge.id}
                  d={edge.path}
                  className={
                    "link-" + edge.status + (edge.primary ? " link-focus" : "")
                  }
                />
              ))}
            </svg>
            {graph.cards.map(({ node, index, left, top }) => {
              const { id, data } = node,
                event = recent.get(id);
              const status =
                event?.status === "done"
                  ? "Complete"
                  : event?.status === "failed"
                    ? "Failed"
                    : stopped
                      ? "Stopped"
                      : event?.status === "running"
                        ? "Running"
                        : "Queued";
              const Icon = roleIcons[data.role];
              const notices = [
                ...new Set(
                  events
                    .filter((item) => item.nodeId === id && item.notice)
                    .map((item) => item.notice!),
                ),
              ];
              const limited = Boolean(
                event?.partial && event.status === "done",
              );
              const round =
                id.match(/^r(\d+)-b\d+/)?.[1] ??
                (id.startsWith("@follow-up-") &&
                !id.startsWith("@follow-up-review")
                  ? String(Number(id.match(/^@follow-up-(\d+)-/)?.[1] ?? 1) + 1)
                  : node.data.role === "Searcher" && !id.startsWith("@manual-")
                    ? "1"
                    : undefined);
              const StateIcon = limited
                ? CircleAlert
                : status === "Complete"
                  ? Check
                  : status === "Failed"
                    ? CircleAlert
                    : status === "Running"
                      ? Activity
                      : status === "Stopped"
                        ? Square
                        : Grip;
              return (
                <button
                  key={id}
                  type="button"
                  className={"flow-card is-" + status}
                  data-agent-id={id}
                  data-input={graph.incoming.has(id)}
                  data-output={graph.outgoing.has(id)}
                  aria-pressed={selectedId === id}
                  aria-label={
                    data.label +
                    ". " +
                    (limited ? "Limited" : status) +
                    (notices.length ? ". Notice: " + notices.join(" ") : "") +
                    ". Open attributes"
                  }
                  onClick={() => onSelect(id)}
                  style={{ left, top, width: cardWidth, height: cardHeight }}
                >
                  <span className="card-kicker">
                    <i>
                      <Icon size={14} />
                    </i>
                    {data.role}
                    <span className="step-id">
                      {round
                        ? "Round " + round
                        : id.startsWith("@manual-")
                          ? "Manual"
                          : "Step " + String(index + 1).padStart(2, "0")}
                    </span>
                  </span>
                  <strong title={data.label}>{data.label}</strong>
                  <span className="card-state">
                    <StateIcon size={12} />
                    {limited ? "Limited" : status}
                    {notices.length > 0 && (
                      <span className="card-notice" title={notices.join(" ")}>
                        <CircleAlert size={12} /> Notice
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="board-controls">
        <button
          aria-label="Zoom out"
          title="Zoom out"
          disabled={zoom <= 0.25}
          onClick={() => zoomTo(zoom - 0.1)}
        >
          <Minus size={14} />
        </button>
        <button
          className="zoom-label"
          aria-label="Reset zoom to 100%"
          title="Reset zoom"
          onClick={() => zoomTo(1)}
        >
          {Math.round(100 * zoom)}%
        </button>
        <button
          aria-label="Zoom in"
          title="Zoom in"
          disabled={zoom >= 1.6}
          onClick={() => zoomTo(zoom + 0.1)}
        >
          <Plus size={14} />
        </button>
        <span />
        <button
          aria-label="Fit workflow"
          title="Fit workflow"
          onClick={() => {
            const el = viewport.current;
            if (el) {
              setFollow(false);
              zoomTo(
                Math.min(
                  1,
                  el.clientWidth / graph.width,
                  el.clientHeight / graph.height,
                ),
              );
            }
          }}
        >
          <Maximize size={14} />
        </button>
        <button
          aria-label="Center on current agent"
          title="Center on current agent"
          onClick={() => {
            onFollow();
            setFollow(true);
            center(
              graph.cards.find(
                (c) => c.node.id === (running ?? events.at(-1)?.nodeId),
              ),
            );
          }}
        >
          {follow ? <LocateFixed size={15} /> : <Crosshair size={15} />}
        </button>
      </div>
    </section>
  );
}

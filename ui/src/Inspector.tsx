import { useEffect, useId, useMemo, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileText,
  GitBranch,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import { ResearchMarkdown } from "./ResearchMarkdown";
import { recordedSourceUrls } from "./canvasReport";
import {
  nodePerformance,
  PerformancePanel,
  type Snapshot,
} from "./PerformancePanel";
import type { ResearchNode, RunEvent, Workflow } from "./workflow";
import {
  inspectorStatus,
  inspectorTimeline,
  type InspectorStatus,
} from "./inspectorTime";
import "./Inspector.css";
import { runUsage, type UsageRoute } from "./runUsage";

type Props = {
  nodes: ResearchNode[];
  edges: Workflow["edges"];
  events: RunEvent[];
  route?: UsageRoute;
  selectedId?: string;
  onSelect: (id: string) => void;
  tab: "timeline" | "attributes";
  onTab: (value: "timeline" | "attributes") => void;
  live: boolean;
  snapshot?: Snapshot | null;
  onClose: () => void;
  strategy: "ebd" | "baseline";
  budget: number;
  model: string;
  native: boolean;
};

const statusLabels: Record<InspectorStatus, string> = {
  idle: "Queued",
  running: "Running",
  done: "Complete",
  failed: "Failed",
  stopped: "Stopped",
};

function StatusMark({
  status,
  partial,
}: {
  status: InspectorStatus;
  partial?: boolean;
}) {
  const Icon =
    status === "done"
      ? Check
      : status === "failed"
        ? CircleAlert
        : status === "stopped"
          ? Square
          : status === "running"
            ? Activity
            : Clock3;
  return (
    <span className={`inspector-status is-${status}`}>
      <Icon size={12} aria-hidden="true" />
      {partial && status === "done" ? "Limited" : statusLabels[status]}
    </span>
  );
}

function timestamp(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Time unavailable"
    : date.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
}

function duration(value: number) {
  if (!Number.isFinite(value)) return "—";
  const seconds = Math.max(0, value) / 1000;
  return seconds < 60
    ? `${seconds.toFixed(1)}s`
    : `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
}

function safeHref(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ["https:", "http:", "mailto:"].includes(url.protocol)
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

export function Inspector({
  nodes,
  edges,
  events,
  route,
  selectedId,
  onSelect,
  tab,
  onTab,
  live,
  snapshot,
  onClose,
  strategy,
  budget,
  model,
  native,
}: Props) {
  const instance = useId();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [live]);

  const timeline = useMemo(
    () => inspectorTimeline(events, live, now),
    [events, live, now],
  );
  const { groups } = timeline;
  const usage = useMemo(
    () => (!native && events.length ? runUsage(events, route ?? {}) : null),
    [events, native, route],
  );
  const recorded = useMemo(() => recordedSourceUrls(events), [events]);
  const selected = nodes.find((node) => node.id === selectedId);
  const selectedLogs =
    groups.find((group) => group.id === selectedId)?.logs ?? [];
  const latest = selectedLogs.at(-1);
  const status = latest
    ? inspectorStatus(latest)
    : (selected?.data.status ?? "idle");
  const recordedParents = selectedLogs.findLast((event) => event.details)
    ?.details?.upstream;
  const parentIds =
    recordedParents ??
    (selected
      ? edges
          .filter((edge) => edge.target === selected.id)
          .map((edge) => edge.source)
      : []);
  const parents = [...new Set(parentIds)].flatMap((id) => {
    const parent = nodes.find((node) => node.id === id);
    return parent ? [parent] : [];
  });
  const isControl = (node: ResearchNode) =>
    !native && (node.id === "@plan" || node.id.startsWith("@follow-up-review"));
  const inputGroups = [
    {
      title: "Evidence inputs",
      nodes: parents.filter((node) => !isControl(node)),
      description: recordedParents
        ? "Recorded research inputs. Failed or unavailable inputs may contain a gap notice instead of findings."
        : "Research steps connected as inputs. Notes become available when they finish.",
    },
    {
      title: "Previous control steps",
      nodes: parents.filter(isControl),
      description:
        "Planning and coverage checks control execution. Their outputs are not included as research notes.",
    },
  ];
  const performance = nodePerformance(selectedLogs, snapshot);
  const nodeModel =
    latest?.details?.model || performance?.model || selected?.data.model;
  const output =
    selected?.data.output || (status === "done" ? latest?.message : undefined);
  const sources = [
    ...new Map(
      selectedLogs
        .flatMap((event) => event.sources ?? [])
        .map((source) => [source.url, source]),
    ).values(),
  ];
  const sourceScope = selectedLogs.findLast(
    (event) => event.sourceScope,
  )?.sourceScope;
  const elapsed = events.length ? duration(timeline.span) : null;
  const notices = [
    ...new Set(
      selectedLogs.flatMap((event) => (event.notice ? [event.notice] : [])),
    ),
  ];
  const tools = selectedLogs.flatMap((event) =>
    event.tool ? [event.tool] : [],
  );

  return (
    <aside className="inspector-pane" aria-label="Study inspector">
      <header className="inspector-header">
        <div
          className="inspector-tabs"
          role="tablist"
          aria-label="Inspector view"
        >
          {(["timeline", "attributes"] as const).map((value) => {
            const Icon = value === "timeline" ? Activity : SlidersHorizontal;
            return (
              <button
                key={value}
                type="button"
                role="tab"
                id={`${instance}-${value}-tab`}
                aria-controls={`${instance}-${value}-panel`}
                aria-selected={tab === value}
                tabIndex={tab === value ? 0 : -1}
                onClick={() => onTab(value)}
                onKeyDown={(event) => {
                  if (
                    ["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                      event.key,
                    )
                  ) {
                    event.preventDefault();
                    const next =
                      event.key === "Home"
                        ? "timeline"
                        : event.key === "End"
                          ? "attributes"
                          : value === "timeline"
                            ? "attributes"
                            : "timeline";
                    onTab(next);
                    document.getElementById(`${instance}-${next}-tab`)?.focus();
                  }
                }}
              >
                <Icon size={14} aria-hidden="true" />
                {value === "timeline" ? "Timeline" : "Attributes"}
              </button>
            );
          })}
        </div>
        <button
          className="inspector-close"
          type="button"
          title="Collapse inspector"
          aria-label="Collapse inspector"
          onClick={onClose}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </header>

      <div
        className="inspector-scroll"
        role="tabpanel"
        id={`${instance}-${tab}-panel`}
        aria-labelledby={`${instance}-${tab}-tab`}
        tabIndex={0}
      >
        {tab === "timeline" ? (
          <>
            <div className="inspector-section-heading inspector-timeline-heading">
              <div>
                <h2>Run activity</h2>
                <span>
                  {events.length
                    ? `${events.length} ${events.length === 1 ? "event" : "events"}${elapsed ? ` · ${elapsed}` : ""}`
                    : "Your research, step by step"}
                </span>
              </div>
              {timeline.growing && (
                <span className="inspector-live">
                  <i />
                  Live
                </span>
              )}
            </div>
            {usage && (
              <section className="run-usage" aria-label="Recorded model usage">
                <strong>{usage.source}</strong>
                <span>{model}</span>
                <div>Tokens · {usage.counts}</div>
                <small>
                  {usage.measured}/{usage.steps} steps with both counts. Model
                  tokens only. Billing may differ.
                </small>
              </section>
            )}
            {groups.length ? (
              <>
                <div
                  className="inspector-time-scale"
                  aria-label="Shared elapsed wall-time scale"
                >
                  <div className="inspector-time-context">
                    <span>
                      Start {timestamp(new Date(timeline.start).toISOString())}
                    </span>
                    <span>
                      {timeline.growing ? "Now" : "Last"}{" "}
                      {timestamp(new Date(timeline.end).toISOString())}
                    </span>
                  </div>
                  <div className="inspector-time-ticks">
                    <span>0s</span>
                    <span>{duration(timeline.span / 2)}</span>
                    <span>{duration(timeline.span)}</span>
                  </div>
                </div>
                <ol className="inspector-timeline">
                  {groups.map((group, index) => {
                    const isOpen = expanded === group.id;
                    const label =
                      nodes.find((node) => node.id === group.id)?.data.label ||
                      group.first.label;
                    return (
                      <li
                        className={`inspector-event-group${selectedId === group.id ? " is-selected" : ""}`}
                        key={group.id}
                      >
                        <span
                          className={`inspector-timeline-dot is-${group.status}`}
                          aria-hidden="true"
                        >
                          {group.status === "done" ? (
                            <Check size={10} />
                          ) : group.status === "failed" ? (
                            <CircleAlert size={10} />
                          ) : group.status === "stopped" ? (
                            <Square size={8} />
                          ) : (
                            <span />
                          )}
                        </span>
                        <button
                          className="inspector-event-toggle"
                          type="button"
                          aria-expanded={isOpen}
                          aria-controls={`${instance}-group-${index}`}
                          onClick={() => setExpanded(isOpen ? null : group.id)}
                        >
                          <span className="inspector-event-title">{label}</span>
                          <ChevronDown
                            className={isOpen ? "is-open" : ""}
                            size={13}
                            aria-hidden="true"
                          />
                          <span className="inspector-event-meta">
                            <StatusMark
                              status={group.status}
                              partial={group.last.partial}
                            />
                            <span>{duration(group.duration)}</span>
                          </span>
                          <span
                            className="inspector-time-track"
                            role="img"
                            aria-label={`Starts ${duration(group.start - timeline.start)} into the run; duration ${duration(group.duration)}. ${statusLabels[group.status]}.`}
                          >
                            <span
                              className={`inspector-time-bar is-${group.status}${group.duration === 0 ? " is-instant" : ""}`}
                              style={{
                                left: `${group.left}%`,
                                width: `${group.width}%`,
                              }}
                            />
                          </span>
                          {group.logs.some((log) => log.notice) && (
                            <span className="inspector-event-preview">
                              {[
                                ...new Set(
                                  group.logs.flatMap((log) =>
                                    log.notice ? [log.notice] : [],
                                  ),
                                ),
                              ].join(" ")}
                            </span>
                          )}
                          {(group.status === "failed" ||
                            group.status === "running") &&
                            group.last.message && (
                              <span className="inspector-event-preview">
                                {group.last.message}
                              </span>
                            )}
                        </button>
                        {isOpen && (
                          <div
                            className="inspector-event-expanded"
                            id={`${instance}-group-${index}`}
                          >
                            <button
                              className="inspector-text-action"
                              type="button"
                              onClick={() => {
                                onSelect(group.id);
                                onTab("attributes");
                              }}
                            >
                              View attributes
                              <ArrowUpRight size={12} aria-hidden="true" />
                            </button>
                            <ol className="inspector-log-list">
                              {group.logs.map((log) => (
                                <li key={log.id}>
                                  <div className="inspector-log-heading">
                                    <time dateTime={log.time}>
                                      {timestamp(log.time)}
                                    </time>
                                    <span
                                      className={`inspector-log-status is-${inspectorStatus(log)}`}
                                    >
                                      {log.partial && log.status === "done"
                                        ? "Limited"
                                        : statusLabels[inspectorStatus(log)]}
                                    </span>
                                  </div>
                                  <p>
                                    {log.status === "done"
                                      ? log.partial
                                        ? "Task completed with gaps. Open attributes to review limitations."
                                        : "Task completed. Open attributes to read the output."
                                      : log.message}
                                  </p>
                                  {log.notice && (
                                    <p className="inspector-notice">
                                      <strong>Notice:</strong> {log.notice}
                                    </p>
                                  )}
                                  {log.tool && (
                                    <p>
                                      <strong>{log.tool.name}:</strong>{" "}
                                      {log.tool.query}
                                    </p>
                                  )}
                                  {log.sourceScope && (
                                    <p>
                                      <strong>Source scope:</strong>{" "}
                                      {log.sourceScope}
                                    </p>
                                  )}
                                  {log.sources && log.sources.length > 0 && (
                                    <details className="inspector-fold inspector-log-input">
                                      <summary>
                                        {log.sources.length}{" "}
                                        {log.sources.length === 1
                                          ? "source"
                                          : "sources"}
                                        <ChevronDown
                                          size={12}
                                          aria-hidden="true"
                                        />
                                      </summary>
                                      <ul className="inspector-log-sources">
                                        {log.sources.map(
                                          (source, sourceIndex) => {
                                            const href = safeHref(source.url);
                                            return (
                                              <li
                                                key={`${source.url}-${sourceIndex}`}
                                              >
                                                {href ? (
                                                  <a
                                                    href={href}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                  >
                                                    {source.title || source.url}
                                                    <ArrowUpRight
                                                      size={10}
                                                      aria-hidden="true"
                                                    />
                                                  </a>
                                                ) : (
                                                  <span>
                                                    {source.title || source.url}
                                                  </span>
                                                )}
                                              </li>
                                            );
                                          },
                                        )}
                                      </ul>
                                    </details>
                                  )}
                                  {log.details &&
                                    (log.details.input ||
                                      log.details.instruction) && (
                                      <details className="inspector-fold inspector-log-input">
                                        <summary>
                                          Inputs & instructions
                                          <ChevronDown
                                            size={12}
                                            aria-hidden="true"
                                          />
                                        </summary>
                                        {log.details.instruction && (
                                          <div>
                                            <h4>Instruction</h4>
                                            <p>{log.details.instruction}</p>
                                          </div>
                                        )}
                                        {log.details.input && (
                                          <div>
                                            <h4>Input</h4>
                                            <pre>{log.details.input}</pre>
                                          </div>
                                        )}
                                      </details>
                                    )}
                                </li>
                              ))}
                            </ol>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
                <p className="inspector-footnote">
                  <Clock3 size={12} aria-hidden="true" />
                  Elapsed time includes pauses.
                  {timeline.growing ? " Refreshes every second." : ""}
                </p>
              </>
            ) : (
              <div className="inspector-empty">
                <Activity size={28} strokeWidth={1.25} aria-hidden="true" />
                <h3>{live ? "Waiting for activity" : "No activity yet"}</h3>
                <p>
                  {live
                    ? "Agent updates will appear here as the run progresses."
                    : "Start a research run to follow agent activity, timing and results."}
                </p>
                <span>Select an agent to inspect its attributes.</span>
              </div>
            )}
          </>
        ) : selected ? (
          <>
            <div className="inspector-node-heading">
              <span className="inspector-eyebrow">{selected.data.role}</span>
              <h2>{selected.data.label}</h2>
              <div className="inspector-node-meta">
                <StatusMark status={status} partial={latest?.partial} />
                {nodeModel && <span title={nodeModel}>{nodeModel}</span>}
              </div>
            </div>
            {notices.map((notice) => (
              <p className="inspector-notice" key={notice}>
                <strong>Notice:</strong> {notice}
              </p>
            ))}
            {selected.data.description && (
              <p className="inspector-node-description">
                {selected.data.description}
              </p>
            )}
            <section className="inspector-section">
              <h3>Prompt</h3>
              <p className="inspector-preserve">
                {latest?.details?.instruction ||
                  selected.data.prompt ||
                  "No prompt recorded for this agent."}
              </p>
            </section>
            {inputGroups
              .filter((group) => group.nodes.length > 0)
              .map((group) => (
                <section className="inspector-section" key={group.title}>
                  <h3>
                    <GitBranch size={13} aria-hidden="true" />
                    {group.title}
                    <span className="inspector-count">
                      {group.nodes.length}
                    </span>
                  </h3>
                  <p className="inspector-input-description">
                    {group.description}
                  </p>
                  <ul className="inspector-parent-list">
                    {group.nodes.map((parent) => (
                      <li key={parent.id}>
                        <button
                          type="button"
                          onClick={() => onSelect(parent.id)}
                        >
                          <span>
                            <strong>{parent.data.label}</strong>
                            <small>
                              {isControl(parent)
                                ? parent.id === "@plan"
                                  ? "Planning"
                                  : "Coverage review"
                                : parent.data.role}
                            </small>
                          </span>
                          <ChevronRight size={13} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            <section className="inspector-section">
              <h3>
                Activity
                {selectedLogs.length > 0 && (
                  <span className="inspector-count">{selectedLogs.length}</span>
                )}
              </h3>
              {selectedLogs.length ? (
                <ol className="inspector-node-activity">
                  {selectedLogs.map((event) => (
                    <li key={event.id}>
                      <time dateTime={event.time}>{timestamp(event.time)}</time>
                      <p
                        className={event.status === "failed" ? "is-failed" : ""}
                      >
                        {event.status === "done"
                          ? event.partial
                            ? "Task completed with gaps"
                            : "Task completed"
                          : event.message ||
                            statusLabels[inspectorStatus(event)]}
                      </p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="inspector-muted">
                  No recorded activity for this agent.
                </p>
              )}
            </section>
            <details className="inspector-fold inspector-section">
              <summary>
                Performance
                <ChevronDown size={13} aria-hidden="true" />
              </summary>
              <PerformancePanel
                data={performance}
                label={selected.data.label}
              />
            </details>
            <section className="inspector-section inspector-output">
              <h3>
                <FileText size={13} aria-hidden="true" />
                Output
                <span className="inspector-response-label">Agent response</span>
              </h3>
              {output ? (
                <div className="inspector-markdown">
                  <ResearchMarkdown text={output} allowMail recorded={selected.data.role === "Writer" ? recorded : undefined} />
                </div>
              ) : (
                <p className="inspector-muted">
                  {status === "running"
                    ? "Output will appear when this agent finishes."
                    : "No output recorded for this agent."}
                </p>
              )}
            </section>
            {sourceScope && (
              <section className="inspector-section">
                <h3>Source scope</h3>
                <p className="inspector-preserve">{sourceScope}</p>
              </section>
            )}
            {tools.length > 0 && (
              <section className="inspector-section">
                <h3>Search tools</h3>
                {tools.map((tool, index) => (
                  <p className="inspector-preserve" key={index}>
                    <strong>{tool.name}</strong>
                    <br />
                    {tool.query}
                  </p>
                ))}
              </section>
            )}
            {sources.length > 0 && (
              <details className="inspector-fold inspector-section">
                <summary>
                  Sources
                  <span className="inspector-count">{sources.length}</span>
                  <ChevronDown size={13} aria-hidden="true" />
                </summary>
                <ol className="inspector-sources">
                  {sources.map((source) => {
                    const href = safeHref(source.url);
                    return (
                      <li key={source.url}>
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <span>{source.title || source.url}</span>
                            <ArrowUpRight size={12} aria-hidden="true" />
                          </a>
                        ) : (
                          <span>{source.title || source.url}</span>
                        )}
                        <small>{source.url}</small>
                      </li>
                    );
                  })}
                </ol>
              </details>
            )}
          </>
        ) : (
          <>
            <div className="inspector-section-heading">
              <div>
                <h2>Run attributes</h2>
                <span>Current research configuration</span>
              </div>
              <SlidersHorizontal size={16} aria-hidden="true" />
            </div>
            <section className="inspector-section inspector-run-settings">
              <h3>Configuration</h3>
              <dl>
                <dt>Strategy</dt>
                <dd>
                  {strategy === "ebd" ? "Environment-Based Design" : "Baseline"}
                </dd>
                <dt>Model</dt>
                <dd>{model}</dd>
                <dt>Budget</dt>
                <dd>
                  {budget} {native ? "researchers" : "agents"}
                </dd>
                <dt>Workflow</dt>
                <dd>{native ? "LangGraph" : "Studio"}</dd>
                <dt>Agents</dt>
                <dd>{nodes.length}</dd>
                <dt>Recorded events</dt>
                <dd>{events.length}</dd>
              </dl>
            </section>
            <div className="inspector-prompt-hint">
              <FileText size={18} strokeWidth={1.5} aria-hidden="true" />
              <h3>Inspect an agent</h3>
              <p>
                Select an agent on the canvas to view its prompt, inputs,
                performance and output.
              </p>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}

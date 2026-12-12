import { DEFAULT_OUTPUT_TOKENS, isOutputLimit } from "../outputLimit";
import { importEngineRun } from "./engineRun";
import { blockedQuestion } from "../studioGuardrails";
import { screenNotes } from "../../src/core/run-guardrails";
import { reportGuardrail } from "./guardedReport";
import {
  createNode,
  type RunEvent,
  type Workflow,
  type Role,
} from "./workflow";

export type NativeRunOptions = {
  question: string;
  strategy: "ebd" | "baseline";
  profile: string;
  researchers: number;
  maxOutputTokens?: number;
  signal: AbortSignal;
  onGraph: (workflow: Workflow, visibleIds: string[]) => void;
  onEvent: (event: RunEvent) => void;
};
export type NativeRecordFile = {
  name: string;
  relativePath: string;
  text: string;
};
type Job = {
  id: string;
  status: "running" | "complete" | "error";
  startedAt: string;
  updatedAt: string;
  runId?: string;
  cancelled?: boolean;
  result?: { runStatus?: string };
};
type RecordEvent = { type: string; at: string; data: Record<string, any> };
const PLAN = "@native-plan";
const WRITER = "@native-writer";
const FINALIZE = "@native-finalize";

/** Pure projection of the native recorder format, also usable for saved records.
 * It never invents agents, sources, model timings, or a successful report. */
export async function nativeRecordSnapshot(
  options: Pick<NativeRunOptions, "question" | "strategy" | "profile">,
  files: NativeRecordFile[],
  job: Pick<Job, "id" | "status" | "startedAt" | "updatedAt">,
): Promise<{ workflow: Workflow; events: RunEvent[] }> {
  const run = await importEngineRun(
    files.map((file) => ({
      name: file.name,
      webkitRelativePath: file.relativePath,
      size: file.text.length,
      text: async () => file.text,
    })),
  );
  const records: RecordEvent[] = (
    files.find((file) => file.name === "events.jsonl")?.text ?? ""
  )
    .split(/\r?\n/)
    .flatMap((line) => {
      try {
        const value = JSON.parse(line);
        return value &&
          typeof value.type === "string" &&
          typeof value.at === "string" &&
          Number.isFinite(Date.parse(value.at)) &&
          value.data &&
          typeof value.data === "object"
          ? [value]
          : [];
      } catch {
        return [];
      }
    });
  const workflow: Workflow = {
    version: 1,
    question: options.question,
    title: `${options.strategy.toUpperCase()} research`,
    nodes: [],
    edges: [],
  };
  const events: RunEvent[] = [];
  const screenedResults = new Map(
    run.results
      .filter((result) => result.status === "ok")
      .map((result) => [
        result.id,
        screenNotes(result.notes ?? "", "research-notes", result.id),
      ]),
  );
  const evidence = run.results
    .filter((result) => result.status === "ok")
    .map((result) => ({
      notes: screenedResults.get(result.id)!.text,
      sources: result.sources,
    }));
  const writerNotice = run.report
    ? reportGuardrail(run.report, evidence)
    : undefined;
  const node = (
    id: string,
    role: Role,
    label: string,
    instruction: string,
    round = 0,
  ) => {
    let found = workflow.nodes.find((item) => item.id === id);
    if (!found) {
      const peers = workflow.nodes.filter(
        (item) => item.position.x === round * 320,
      ).length;
      found = createNode(role, id, round * 320, peers * 240);
      found.data = {
        ...found.data,
        label,
        prompt: instruction,
        model: run.model ?? options.profile,
        budget: 1,
      };
      workflow.nodes.push(found);
    }
    return found;
  };
  const connect = (source: string, target: string) => {
    if (
      source === target ||
      workflow.edges.some(
        (edge) => edge.source === source && edge.target === target,
      )
    )
      return;
    workflow.edges.push({
      id: `${source}>${target}`,
      source,
      target,
      type: "smoothstep",
    });
  };
  const emit = (
    id: string,
    nodeId: string,
    status: RunEvent["status"],
    message: string,
    time: string,
    sources?: RunEvent["sources"],
    notice?: string,
  ) => {
    const current = workflow.nodes.find((item) => item.id === nodeId);
    if (!current) return;
    current.data.status = status;
    if (status === "done") current.data.output = message;
    events.push({
      id: `${job.id}:${id}`,
      nodeId,
      label: current.data.label,
      status,
      message,
      time,
      sources,
      ...(notice && { notice }),
      details: {
        input: options.question,
        instruction: current.data.prompt,
        model: current.data.model,
        upstream: workflow.edges
          .filter((edge) => edge.target === nodeId)
          .map((edge) => edge.source),
      },
    });
  };
  node(PLAN, "Analyst", "Plan research", options.question);
  const roundIds = new Map<number, string[]>();
  for (const record of records) {
    if (record.type !== "decision") continue;
    const data = record.data;
    const round = Number(data.round);
    if (!Number.isInteger(round) || round < 1 || round > 9) continue;
    const parent = data.phase === "init" ? PLAN : `@native-review-${round}`;
    if (parent !== PLAN)
      node(
        parent,
        "Analyst",
        `Review round ${round - 1}`,
        "Review completed research and decide follow-up tasks.",
        round * 2 - 2,
      );
    const previous = roundIds.get(round - 1) ?? [PLAN];
    if (parent !== PLAN) for (const id of previous) connect(id, parent);
    const ids: string[] = [];
    for (const brief of Array.isArray(data.accepted) ? data.accepted : []) {
      if (typeof brief.id !== "string" || !/^r\d+-b\d+$/.test(brief.id))
        continue;
      node(
        brief.id,
        "Searcher",
        String(brief.objective || brief.id),
        [
          brief.objective,
          ...(Array.isArray(brief.keyQuestions) ? brief.keyQuestions : []),
        ]
          .filter(Boolean)
          .join("\n"),
        round * 2 - 1,
      );
      connect(parent, brief.id);
      ids.push(brief.id);
    }
    roundIds.set(round, ids.length ? ids : [parent]);
  }
  for (const record of records) {
    if (record.type !== "node-start" || record.data.node !== "observe")
      continue;
    const round = Number(record.data.round) + 1;
    if (!Number.isInteger(round) || round < 2 || round > 9) continue;
    const id = `@native-review-${round}`;
    node(
      id,
      "Analyst",
      `Review round ${round - 1}`,
      "Review completed research and decide follow-up tasks.",
      round * 2 - 2,
    );
    for (const parent of roundIds.get(round - 1) ?? [PLAN]) connect(parent, id);
    if (!roundIds.has(round)) roundIds.set(round, [id]);
  }
  const maxRound = Math.max(0, ...roundIds.keys());
  const tails = roundIds.get(maxRound) ?? [PLAN];
  // Synthesis is a recorded graph stage, not an additional researcher.
  if (
    records.some(
      (record) =>
        record.data.node === "finalize" || record.data.node === "write",
    ) ||
    run.writerInput ||
    run.report
  ) {
    node(
      FINALIZE,
      "Organizer",
      "Prepare writer input",
      "Organize the recorded research material.",
      maxRound * 2 + 1,
    );
    for (const id of tails) connect(id, FINALIZE);
  }
  if (records.some((record) => record.data.node === "write") || run.report) {
    node(
      WRITER,
      "Writer",
      "Write research report",
      "Write the final report using the recorded synthesis and sources.",
      maxRound * 2 + 2,
    );
    connect(FINALIZE, WRITER);
  }
  for (const [index, record] of records.entries()) {
    const data = record.data;
    const id =
      data.node === "plan"
        ? PLAN
        : data.node === "research"
          ? data.briefId
          : data.node === "observe"
            ? `@native-review-${Number(data.round) + 1}`
            : data.node === "finalize"
              ? FINALIZE
              : data.node === "write"
                ? WRITER
                : undefined;
    if (record.type === "node-start" && typeof id === "string")
      emit(
        `record-${index}`,
        id,
        "running",
        data.node === "research"
          ? "The native LangGraph researcher node started."
          : "The native LangGraph node started.",
        record.at,
      );
    if (record.type === "node-error" && typeof id === "string")
      emit(
        `record-${index}`,
        id,
        "failed",
        "The native graph node did not finish. See the local run record for diagnostics.",
        record.at,
      );
    if (record.type === "decision") {
      const parent =
        data.phase === "init" ? PLAN : `@native-review-${data.round}`;
      emit(
        `record-${index}`,
        parent,
        "done",
        typeof data.rationale === "string" && data.rationale.trim()
          ? data.rationale
          : "Research decisions recorded.",
        record.at,
      );
    }
    if (record.type === "result") {
      const result = run.results.find((item) => item.id === data.id);
      if (result)
        emit(
          `record-${index}`,
          result.id,
          result.status === "ok" ? "done" : "failed",
          result.status === "ok"
            ? result.notes || "Research completed; no notes were returned."
            : "The researcher did not finish. See the local run record for diagnostics.",
          record.at,
          result.sources.map((source) => ({
            title: source.title ?? source.url,
            url: source.url,
          })),
          screenedResults.get(result.id)?.findings.length
            ? "Guardrail · Quarantine · " +
                [
                  ...new Set(
                    screenedResults
                      .get(result.id)!
                      .findings.map((finding) => finding.message),
                  ),
                ].join(" ")
            : undefined,
        );
    }
    if (record.type === "node-end" && data.node === "finalize")
      emit(
        `record-${index}`,
        FINALIZE,
        "done",
        "Writer input recorded.",
        record.at,
      );
    if (record.type === "node-end" && data.node === "write" && run.report)
      emit(
        `record-${index}`,
        WRITER,
        "done",
        run.report,
        record.at,
        undefined,
        writerNotice,
      );
  }
  // Old records have decisions/results but no node-boundary callback. Only use
  // the server's real completion time when no writer-end record was available.
  if (
    job.status === "complete" &&
    run.report &&
    !events.some((event) => event.nodeId === WRITER && event.status === "done")
  )
    emit(
      "report",
      WRITER,
      "done",
      run.report,
      job.updatedAt,
      undefined,
      writerNotice,
    );
  return { workflow, events };
}

class EngineRequestFailure extends Error {
  constructor(readonly status: number) {
    super(
      `The native engine request failed (${status}). Check the engine server.`,
    );
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/engine${path}`, init);
  if (
    !response.ok ||
    !(response.headers.get("content-type") ?? "").includes("application/json")
  )
    throw new EngineRequestFailure(response.status);
  return (await response.json()) as T;
}

function pause(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(
        signal.reason ?? new DOMException("Research stopped.", "AbortError"),
      );
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, 750);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}

export async function runNativeResearch(
  options: NativeRunOptions,
): Promise<void> {
  const { question, strategy, profile, researchers, signal, onGraph, onEvent } =
    options;
  if (!question.trim() || question.length > 6000)
    throw new Error("Enter a question of 1-6000 characters.");
  const questionBlock = blockedQuestion(question);
  if (questionBlock) throw new Error(questionBlock);
  if (!["ebd", "baseline"].includes(strategy))
    throw new Error("Choose EBD or Baseline research.");
  if (!["haiku", "luna"].includes(profile))
    throw new Error("Choose a native engine model profile.");
  if (!Number.isInteger(researchers) || researchers < 1 || researchers > 12)
    throw new Error("Choose a researcher budget between 1 and 12.");
  const maxOutputTokens = options.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS;
  if (!isOutputLimit(maxOutputTokens))
    throw new Error("Choose an output limit between 1024 and 64000 tokens.");
  signal.throwIfAborted();
  const plan = createNode("Analyst", PLAN, 0, 0);
  plan.data = {
    ...plan.data,
    label: "Plan research",
    model: profile,
    prompt: question,
  };
  onGraph(
    {
      version: 1,
      title: `${strategy.toUpperCase()} research`,
      question,
      nodes: [plan],
      edges: [],
    },
    [PLAN],
  );
  let job: Job | undefined;
  let cancellation: Promise<unknown> | undefined;
  const stop = () => {
    if (job && job.status === "running" && !cancellation)
      cancellation = request(`/jobs/${encodeURIComponent(job.id)}`, {
        method: "DELETE",
      });
    // Observe errors immediately; the finally block still awaits cancellation.
    void cancellation?.catch(() => {});
  };
  const seen = new Set<string>();
  let latest: Workflow | undefined;
  let recordRetries = 0;
  signal.addEventListener("abort", stop);
  try {
    // Do not abort the start response: its job id is needed to cancel a run if
    // Stop was clicked while the server was accepting the request.
    job = await request<Job>("/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "research",
        question,
        strategy,
        profile,
        researchers,
        maxOutputTokens,
      }),
    });
    if (typeof job.id !== "string" || !/^[a-f\d-]+$/.test(job.id))
      throw new Error("The native engine returned an invalid job id.");
    if (signal.aborted) stop();
    while (true) {
      signal.throwIfAborted();
      job = await request<Job>(`/jobs/${job.id}`, { signal });
      if (job.runId) {
        let files: NativeRecordFile[];
        try {
          ({ files } = await request<{ files: NativeRecordFile[] }>(
            `/jobs/${job.id}/files`,
            { signal },
          ));
          recordRetries = 0;
        } catch (error) {
          // A file can briefly be locked or not visible yet on Windows. The
          // bounded retry also covers the transition to the final summary.
          if (
            error instanceof EngineRequestFailure &&
            error.status === 409 &&
            recordRetries++ < 4
          ) {
            await pause(signal);
            continue;
          }
          throw error;
        }
        const snapshot = await nativeRecordSnapshot(options, files, job);
        signal.throwIfAborted();
        onGraph(
          snapshot.workflow,
          snapshot.workflow.nodes.map((node) => node.id),
        );
        latest = snapshot.workflow;
        for (const event of snapshot.events)
          if (!seen.has(event.id)) {
            seen.add(event.id);
            onEvent(event);
          }
      }
      if (job.status !== "running") {
        if (job.cancelled)
          throw new DOMException("Research stopped.", "AbortError");
        if (job.status === "error" || job.result?.runStatus !== "ok")
          throw new Error(
            "The native research run failed. See its local run record for diagnostics.",
          );
        if (
          !latest?.nodes.some(
            (node) => node.id === WRITER && node.data.status === "done",
          )
        )
          throw new Error(
            "The native engine completed without a readable final report.",
          );
        return;
      }
      await pause(signal);
    }
  } catch (error) {
    const message = signal.aborted
      ? "Research stopped."
      : "The native research run could not finish. See the local run record for diagnostics.";
    for (const node of latest?.nodes ?? [])
      if (node.data.status === "running")
        onEvent({
          id: `${job?.id}:stopped:${node.id}`,
          nodeId: node.id,
          label: node.data.label,
          status: "failed",
          message,
          time: new Date().toISOString(),
        });
    throw error;
  } finally {
    signal.removeEventListener("abort", stop);
    // A browser/network/callback error must not leave an unobserved paid run.
    if (job?.status === "running") stop();
    await cancellation?.catch(() => {});
  }
}

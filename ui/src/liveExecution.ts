import { blockedQuestion } from "../studioGuardrails";
import { screenNotes } from "../../src/core/run-guardrails";
import { reportGuardrail } from "./guardedReport";
import { searchCapacity } from "../searchCapacity";
import {
  studioStrategy,
  strategyInstructions,
  strategyNodePrompt,
  type StudioStrategy,
} from "../studioStrategy";
import {
  compactWorkflow,
  requestModelPlan,
  requestedWorkers,
  validateAgentBudget,
  type ModelProfile,
} from "./aiPlanner";
import type { NodePerformance } from "./PerformancePanel";
import {
  createNode,
  executionOrder,
  type ResearchNode,
  type Role,
  type RunEvent,
  type Workflow,
} from "./workflow";

const PLAN = "@plan";
const REVIEW = "@follow-up-review";
const NOTE_LIMIT = 12_000;
const AUTO_REVIEW_ROUNDS = 3;

function isReview(id: string) {
  return id === REVIEW || id.startsWith(`${REVIEW}-`);
}

type RunContext = {
  question: string;
  title: string;
  profile: ModelProfile;
  searchConfigId?: string;
  agentBudget?: number;
  maxOutputTokens?: number;
  strategy?: StudioStrategy;
  signal: AbortSignal;
};

export type LiveWorkflowOptions = RunContext & {
  preparedPlan?: {
    workflow: Workflow;
    model: string;
    planNotice?: string;
    performance?: NodePerformance;
  };
  waitForNext?: (signal: AbortSignal) => Promise<void>;
  onGraph: (workflow: Workflow, visibleIds: string[]) => void;
  onEvent: (event: RunEvent) => void;
  onPlanned?: () => void;
  onSearchReady?: (add: (instruction: string) => void) => void;
};

type RequestContext = RunContext & { requestId: string };
type FollowUpTask = { label: string; instruction: string };
type Result = {
  output: string;
  performance?: NodePerformance;
  sources?: unknown;
  sourceScope?: unknown;
  notice?: string;
  screeningNotice?: string;
  partial?: boolean;
  tool?: RunEvent["tool"];
};

export type LiveExecutionDependencies = {
  plan: (input: RequestContext) => Promise<{
    workflow: Workflow;
    model: string;
    performance?: NodePerformance;
    planNotice?: string;
  }>;
  runNode: (
    input: RequestContext & {
      node: ResearchNode;
      upstream: string[];
      singleAgent?: boolean;
    },
  ) => Promise<Result>;
  review: (
    input: RequestContext & {
      notes: string;
      maxFollowUps?: number;
      reviewRound?: number;
    },
  ) => Promise<{
    plan: unknown;
    performance?: NodePerformance;
    notice?: string;
    screeningNotice?: string;
  }>;
};

async function post<T>(
  path: string,
  body: object,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error || "The research request could not finish.");
  return data as T;
}

const backend: LiveExecutionDependencies = {
  plan: ({
    question,
    title,
    profile,
    signal,
    requestId,
    agentBudget,
    maxOutputTokens,
    strategy,
  }) =>
    requestModelPlan(
      question,
      title,
      signal,
      profile.id,
      profile.configId,
      requestId,
      agentBudget,
      strategy,
      maxOutputTokens,
    ),
  runNode: ({
    question,
    profile,
    searchConfigId,
    requestId,
    node,
    upstream,
    signal,
    singleAgent,
    strategy,
    agentBudget,
    maxOutputTokens,
  }) =>
    post(
      "/api/node",
      {
        question,
        profile: profile.id,
        configId: profile.configId,
        searchConfigId,
        requestId,
        node: node.data,
        ...(profile.id === "local" &&
        !searchConfigId &&
        node.data.role === "Searcher"
          ? { useResearchTool: true }
          : {}),
        upstream,
        strategy,
        agentBudget,
        maxOutputTokens,
        ...(singleAgent ? { singleAgent: true } : {}),
      },
      signal,
    ),
  review: ({
    question,
    profile,
    requestId,
    notes,
    signal,
    maxFollowUps,
    strategy,
    agentBudget,
    maxOutputTokens,
    reviewRound,
  }) =>
    post(
      "/api/follow-ups",
      {
        question,
        profile: profile.id,
        configId: profile.configId,
        requestId,
        notes,
        strategy,
        agentBudget,
        maxOutputTokens,
        reviewRound,
        ...(maxFollowUps !== undefined ? { maxFollowUps } : {}),
      },
      signal,
    ),
};

function stageNode(
  role: Role,
  id: string,
  label: string,
  prompt: string,
  model: string,
) {
  const node = createNode(role, id, 0, 0);
  return {
    ...node,
    data: {
      ...node.data,
      label,
      description: prompt.slice(0, 160),
      prompt,
      model,
    },
  };
}

function edge(source: string, target: string): Workflow["edges"][number] {
  return { id: `${source}>${target}`, source, target, type: "smoothstep" };
}

function terminalWriters(workflow: Workflow) {
  const sources = new Set(workflow.edges.map(({ source }) => source));
  return workflow.nodes.filter((node) => !sources.has(node.id));
}

function validatePrimaryPlan(workflow: Workflow) {
  const ids = workflow.nodes.map(({ id }) => id);
  if (
    ids.length === 0 ||
    ids.length > 64 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !/^[a-zA-Z0-9_-]{1,64}$/.test(id))
  )
    throw new Error("The initial research plan has invalid task IDs or size.");
  if (terminalWriters(workflow).some(({ data }) => data.role !== "Writer"))
    throw new Error("Every research branch must lead to a final writer.");
  executionOrder(workflow.nodes, workflow.edges);
}

function followUpTasks(value: unknown): FollowUpTask[] {
  const tasks = (value as { tasks?: unknown })?.tasks;
  if (!Array.isArray(tasks) || tasks.length > 2)
    throw new Error("The review returned an invalid follow-up plan.");
  const labels = new Set<string>();
  return tasks.map((task: unknown) => {
    const entry = task as Partial<FollowUpTask> | null;
    const label = typeof entry?.label === "string" ? entry.label.trim() : "";
    const instruction =
      typeof entry?.instruction === "string" ? entry.instruction.trim() : "";
    const key = label.toLowerCase().replace(/\s+/g, " ");
    if (
      !label ||
      label.length > 120 ||
      !instruction ||
      instruction.length > 1000 ||
      labels.has(key)
    )
      throw new Error(
        "The review returned an incomplete or repeated search task.",
      );
    labels.add(key);
    return { label, instruction };
  });
}

function reviewNotes(nodes: ResearchNode[], outputs: Map<string, string>) {
  const findings = nodes.filter(
    ({ id }) => id !== PLAN && !isReview(id) && outputs.has(id),
  );
  const budget = Math.floor(NOTE_LIMIT / Math.max(1, findings.length));
  return findings
    .map((node) => {
      const heading = `${node.data.label}:\n`;
      const limit = Math.max(0, budget - heading.length - 2);
      const output = outputs.get(node.id) ?? "";
      return heading + output.slice(0, limit);
    })
    .join("\n\n")
    .slice(0, NOTE_LIMIT);
}

function reportSources(
  value: unknown,
): NonNullable<RunEvent["sources"]> | undefined {
  if (!Array.isArray(value)) return undefined;
  const unique = new Map<string, { title: string; url: string }>();
  for (const source of value.slice(0, 100)) {
    if (typeof source?.url !== "string" || typeof source?.title !== "string")
      continue;
    try {
      const url = new URL(source.url);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        continue;
      const title = source.title.trim().slice(0, 256);
      if (title) unique.set(url.href, { title, url: url.href });
    } catch {
      // Invalid provider links do not count as report sources.
    }
  }
  return unique.size ? [...unique.values()] : undefined;
}

function reportSourceScope(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const scope = value.trim();
  return scope && scope.length <= 500 && !/[\u0000-\u001f\u007f]/.test(scope)
    ? scope
    : undefined;
}

export async function runLiveWorkflow(
  options: LiveWorkflowOptions,
  overrides: Partial<LiveExecutionDependencies> = {},
): Promise<Workflow> {
  const {
    question,
    title,
    profile,
    searchConfigId,
    agentBudget,
    maxOutputTokens,
    signal,
    onGraph,
    onEvent,
  } = options;
  if (
    typeof question !== "string" ||
    !question.trim() ||
    question.length > 6000
  )
    throw new Error("Enter a request of 1-6000 characters.");
  const questionBlock = blockedQuestion(question);
  if (questionBlock) throw new Error(questionBlock);
  const strategy = studioStrategy(options.strategy);
  validateAgentBudget(question, agentBudget);
  const context = {
    question,
    title,
    profile,
    searchConfigId,
    agentBudget,
    maxOutputTokens,
    strategy,
    signal,
  };
  const compactBudget =
    agentBudget === 1 || agentBudget === 2 ? agentBudget : undefined;
  const request = { ...backend, ...overrides };
  const plan = stageNode(
    "Request",
    PLAN,
    "Plan research",
    question,
    profile.model,
  );
  let workflow: Workflow = compactBudget
    ? compactWorkflow(question, title, profile.model, compactBudget, strategy)
    : {
        version: 1,
        title,
        question,
        nodes: [plan],
        edges: [],
      };
  const visible = new Set<string>(compactBudget ? [] : [plan.id]);
  const outputs = new Map<string, string>();
  const evidence = new Map<
    string,
    { notes: string; sources: { url: string }[] }
  >();
  const mergeNotices = (...notices: (string | undefined)[]) =>
    [
      ...new Set(
        notices.filter(
          (notice): notice is string =>
            typeof notice === "string" && Boolean(notice.trim()),
        ),
      ),
    ].join("\n") || undefined;
  const publish = () => onGraph(workflow, [...visible]);

  async function runStep<T extends Result>(
    node: ResearchNode,
    parentIds: string[],
    input: string,
    message: string,
    execute: (requestId: string) => Promise<T>,
    waveStarted = false,
  ) {
    signal.throwIfAborted();
    if (!waveStarted) await options.waitForNext?.(signal);
    signal.throwIfAborted();
    const started: RunEvent = {
      id: crypto.randomUUID(),
      nodeId: node.id,
      label: node.data.label,
      status: "running",
      message,
      time: new Date().toISOString(),
      details: {
        input,
        upstream: parentIds,
        instruction: node.data.prompt,
        model: node.data.model,
      },
    };
    onEvent(started);
    try {
      const result = await execute(started.id);
      signal.throwIfAborted();
      if (typeof result.output !== "string" || !result.output.trim())
        throw new Error("The agent returned no output.");
      const rawOutput = result.output;
      let notice = mergeNotices(result.notice, result.screeningNotice);
      let downstreamOutput = rawOutput;
      if (node.id !== PLAN && !isReview(node.id)) {
        if (writers.has(node.id)) {
          const completedEvidence = [...evidence.values()];
          // A single agent has no independent notes. Its returned search URLs
          // establish URL provenance only, never support for generated numbers.
          if (compactBudget === 1)
            completedEvidence.push({
              notes: "",
              sources: reportSources(result.sources) ?? [],
            });
          notice = mergeNotices(
            notice,
            reportGuardrail(rawOutput, completedEvidence),
          );
        } else {
          const phase = ["Searcher", "Reader"].includes(node.data.role)
            ? "research-notes"
            : "synthesis";
          const screened = screenNotes(rawOutput, phase, node.id);
          downstreamOutput = screened.text;
          const count = screened.findings.reduce(
            (total, finding) => total + finding.count,
            0,
          );
          if (count)
            notice = mergeNotices(
              notice,
              `Guardrail · Quarantine · ${count} instruction-like ${count === 1 ? "line" : "lines"} withheld from downstream prompts. Original retained in the event log.`,
            );
          if (["Searcher", "Reader"].includes(node.data.role))
            evidence.set(node.id, {
              notes: downstreamOutput,
              sources: reportSources(result.sources) ?? [],
            });
        }
      }
      onEvent({
        ...started,
        id: crypto.randomUUID(),
        status: "done",
        message: rawOutput,
        performance: result.performance,
        sources: reportSources(result.sources),
        sourceScope: reportSourceScope(result.sourceScope),
        ...(notice && { notice }),
        ...(result.partial && { partial: true }),
        ...(result.tool && { tool: result.tool }),
        time: new Date().toISOString(),
      });
      return { ...result, output: downstreamOutput, notice };
    } catch (error) {
      signal.throwIfAborted();
      onEvent({
        ...started,
        id: crypto.randomUUID(),
        status: "failed",
        message:
          error instanceof Error
            ? error.message
            : "The agent could not finish.",
        time: new Date().toISOString(),
      });
      throw error;
    }
  }

  signal.throwIfAborted();
  publish();
  if (!compactBudget) {
    const initial = await runStep(
      plan,
      [],
      question,
      options.preparedPlan
        ? "Reusing the approved research plan."
        : "Planning the initial research tasks.",
      async (requestId) => {
        const result =
          options.preparedPlan ??
          (await request.plan({ ...context, requestId }));
        if (options.preparedPlan) {
          if (result.workflow.question !== question)
            throw new Error(
              "The approved research plan belongs to a different question. Plan again before running.",
            );
          if (
            result.model !== profile.model ||
            result.workflow.nodes.some(
              ({ data }) => data.model !== profile.model,
            )
          )
            throw new Error(
              "The approved research plan uses a different model. Plan again before running.",
            );
        }
        validatePrimaryPlan(result.workflow);
        const count = result.workflow.nodes.length;
        if (agentBudget !== undefined && count + 1 > agentBudget)
          throw new Error(
            "The initial research plan exceeds the agent budget, including the planner.",
          );
        return {
          ...result,
          notice: result.planNotice,
          output: options.preparedPlan
            ? `Reused the approved research plan with ${count} research ${count === 1 ? "task" : "tasks"}.`
            : `The plan created ${count} research ${count === 1 ? "task" : "tasks"}.`,
        };
      },
    );
    const initialTargets = new Set(
      initial.workflow.edges.map(({ target }) => target),
    );
    workflow = {
      ...initial.workflow,
      question,
      title,
      nodes: [plan, ...initial.workflow.nodes],
      edges: [
        ...initial.workflow.edges,
        ...initial.workflow.nodes
          .filter(({ id }) => !initialTargets.has(id))
          .map(({ id }) => edge(PLAN, id)),
      ],
    };
    outputs.set(PLAN, initial.output);
  }
  const writers = new Set(terminalWriters(workflow).map(({ id }) => id));

  let reviewed =
    compactBudget !== undefined ||
    requestedWorkers(question) !== undefined ||
    !workflow.nodes.some(({ data }) => data.role === "Searcher");
  let reviewRounds = 0;
  const searchedInstructions = new Set<string>();
  const limitations = new Set<string>();
  const missing = new Set<string>();
  let successfulSearches = 0;
  let firstSearchError: Error | undefined;
  let reviewFailed = false;
  // Planning reserves every original task, including the still-hidden writer.
  // Manual work is attached immediately and goes through the same scheduler.
  let manualCount = 0;
  let acceptingSearches = true;
  if (
    agentBudget &&
    !compactBudget &&
    requestedWorkers(question) === undefined
  ) {
    options.onSearchReady?.((value) => {
      signal.throwIfAborted();
      if (!acceptingSearches || [...writers].some((id) => visible.has(id)))
        throw new Error("Research has closed for this run.");
      if (workflow.nodes.length >= agentBudget)
        throw new Error("All remaining slots are reserved for planned agents.");
      const instruction = value.trim();
      const instructionBlock = blockedQuestion(instruction);
      if (instructionBlock) throw new Error(instructionBlock);
      if (!instruction || instruction.length > 500)
        throw new Error("Enter a search task up to 500 characters.");
      const normalized = instruction.toLowerCase().replace(/\s+/g, " ");
      if (searchedInstructions.has(normalized))
        throw new Error("That search is already in the workflow.");
      searchedInstructions.add(normalized);
      const id = "@manual-" + ++manualCount;
      const parent =
        workflow.nodes.findLast((node) => isReview(node.id))?.id ?? PLAN;
      const agent = stageNode(
        "Searcher",
        id,
        instruction.slice(0, 90),
        instruction,
        profile.model,
      );
      agent.data.budget = 5;
      workflow = {
        ...workflow,
        nodes: [...workflow.nodes, agent],
        edges: [
          ...workflow.edges,
          edge(parent, id),
          ...[...writers].map((writer) => edge(id, writer)),
        ],
      };
      visible.add(id);
      publish();
    });
  }
  options.onPlanned?.();
  try {
    while (outputs.size < workflow.nodes.length) {
      signal.throwIfAborted();
      const pending = workflow.nodes.filter(({ id }) => !outputs.has(id));
      const beforeWriters = pending.filter(({ id }) => !writers.has(id));
      if (!reviewed && beforeWriters.length === 0) {
        if (
          agentBudget !== undefined &&
          agentBudget - workflow.nodes.length < 2
        ) {
          reviewed = true;
          limitations.add(
            "The agent budget did not allow another coverage review and follow-up search. Identify unresolved gaps using only the completed findings.",
          );
          continue;
        }
        if (
          (strategy === "baseline" && reviewRounds >= 1) ||
          (agentBudget === undefined && reviewRounds >= AUTO_REVIEW_ROUNDS)
        ) {
          reviewed = true;
          limitations.add(
            "The coverage review reached its round limit. Identify unresolved gaps using only the completed findings.",
          );
          continue;
        }
        reviewRounds += 1;
        const reviewId =
          reviewRounds === 1 ? REVIEW : `${REVIEW}-${reviewRounds}`;
        const parents = [
          ...new Set(
            workflow.edges
              .filter(
                ({ target, source }) =>
                  writers.has(target) && source !== PLAN && !isReview(source),
              )
              .map(({ source }) => source),
          ),
        ];
        const review = stageNode(
          "Analyst",
          reviewId,
          "Review research coverage",
          "Check the completed research for gaps that need another search." +
            strategyInstructions(strategy, "review"),
          profile.model,
        );
        const notes = reviewNotes(workflow.nodes, outputs);
        const maxFollowUps =
          agentBudget === undefined
            ? undefined
            : Math.min(2, agentBudget - workflow.nodes.length - 1);
        workflow = {
          ...workflow,
          nodes: [...workflow.nodes, review],
          edges: [
            ...workflow.edges,
            ...parents.map((id) => edge(id, reviewId)),
            ...[...writers].map((id) => edge(reviewId, id)),
          ],
        };
        visible.add(reviewId);
        publish();
        try {
          const decision = await runStep(
            review,
            parents,
            notes,
            "Deciding whether more search agents are needed.",
            async (requestId) => {
              const result = await request.review({
                ...context,
                notes,
                requestId,
                reviewRound: reviewRounds,
                ...(maxFollowUps !== undefined ? { maxFollowUps } : {}),
              });
              const selected = followUpTasks(result.plan);
              const uniqueInstructions = new Set(searchedInstructions);
              const proposed = selected.filter(({ instruction }) => {
                const key = instruction
                  .toLowerCase()
                  .replace(/\s+/g, " ")
                  .trim();
                if (uniqueInstructions.has(key)) return false;
                uniqueInstructions.add(key);
                return true;
              });
              // Manual searches may have arrived while this review was running.
              const available =
                agentBudget === undefined
                  ? 2
                  : Math.min(2, agentBudget - workflow.nodes.length);
              const tasks = proposed.slice(0, Math.max(0, available));
              if (tasks.length < proposed.length)
                limitations.add(
                  "The agent budget prevented some proposed follow-up searches. Treat those unperformed searches as unresolved and use only actual findings.",
                );
              for (const { instruction } of tasks)
                searchedInstructions.add(
                  instruction.toLowerCase().replace(/\s+/g, " ").trim(),
                );
              return {
                ...result,
                tasks,
                output: tasks.length
                  ? `Added ${tasks.length} follow-up ${tasks.length === 1 ? "search" : "searches"}.\n\n${tasks.map(({ label, instruction }) => `- ${label}: ${instruction}`).join("\n")}`
                  : proposed.length
                    ? "The agent budget is exhausted. No additional searches were added."
                    : selected.length
                      ? "The coverage review repeated completed checks. No additional searches were added."
                      : "The coverage review selected no additional searches.",
              };
            },
          );
          outputs.set(reviewId, decision.output);
          reviewed = decision.tasks.length === 0;
          const followUps = decision.tasks.map(({ label, instruction }, i) => {
            const agent = stageNode(
              "Searcher",
              reviewRounds === 1
                ? `@follow-up-${i + 1}`
                : `@follow-up-${reviewRounds}-${i + 1}`,
              label,
              instruction,
              profile.model,
            );
            return { ...agent, data: { ...agent.data, budget: 5 } };
          });
          // The event listener can also schedule a manual search synchronously.
          if (agentBudget !== undefined)
            followUps.splice(Math.max(0, agentBudget - workflow.nodes.length));
          if (followUps.length) {
            workflow = {
              ...workflow,
              nodes: [...workflow.nodes, ...followUps],
              edges: [
                ...workflow.edges,
                ...followUps.flatMap((node) => [
                  edge(reviewId, node.id),
                  ...[...writers].map((id) => edge(node.id, id)),
                ]),
              ],
            };
          }
        } catch {
          signal.throwIfAborted();
          reviewFailed = true;
          reviewed = true;
          outputs.set(reviewId, "");
        }
        continue;
      }

      const candidates = reviewed ? pending : beforeWriters;
      const parents = new Map<string, string[]>();
      for (const { source, target } of workflow.edges) {
        const upstream = parents.get(target) ?? [];
        upstream.push(source);
        parents.set(target, upstream);
      }
      const ready = candidates.filter(({ id }) =>
        (parents.get(id) ?? []).every((parent) => outputs.has(parent)),
      );
      if (!ready.length) throw new Error("The workflow has no runnable task.");
      for (const node of ready) visible.add(node.id);
      publish();

      // Searches share a rolling pool; non-search operations wait until it drains.
      // Each replacement checks the pause barrier before it starts.
      async function executeNode(node: ResearchNode, waveStarted = false) {
        const ids = parents.get(node.id) ?? [];
        const inputs = ids.filter((id) => id !== PLAN && !isReview(id));
        if (inputs.length && inputs.every((id) => missing.has(id))) {
          // Do not ask an analyst to infer findings from a failed branch.
          const message =
            "Skipped because the required upstream research was unavailable.";
          if (writers.has(node.id))
            throw firstSearchError ?? new Error(message);
          missing.add(node.id);
          outputs.set(
            node.id,
            "Unavailable: " + node.data.label + ". " + message,
          );
          onEvent({
            id: crypto.randomUUID(),
            nodeId: node.id,
            label: node.data.label,
            status: "failed",
            message,
            time: new Date().toISOString(),
          });
          return;
        }
        const upstream = inputs.map((id) => outputs.get(id) ?? "");
        if (reviewFailed && writers.has(node.id))
          upstream.push(
            "The coverage review could not finish. Identify unresolved gaps in the available findings.",
          );
        if (writers.has(node.id)) upstream.push(...limitations);
        const result = await runStep(
          node,
          ids,
          upstream.join("\n\n"),
          compactBudget === 1
            ? "Searching for sources and writing the final report."
            : node.data.role === "Searcher"
              ? "Searching for sources and processing the results."
              : "Processing inputs with the selected model.",
          (requestId) =>
            request.runNode({
              ...context,
              requestId,
              node: {
                ...node,
                data: {
                  ...node.data,
                  prompt: strategyNodePrompt(node.data.prompt, strategy),
                },
              },
              upstream,
              ...(compactBudget === 1 ? { singleAgent: true } : {}),
            }),
          waveStarted,
        );
        outputs.set(node.id, result.output);
        if (node.data.role === "Searcher") {
          successfulSearches++;
          if (result.partial)
            limitations.add(
              "Limited search: " +
                node.data.label +
                ". Only source metadata was recovered. State this limitation and do not infer missing content.",
            );
        }
      }

      const searches = candidates.filter(
        (node) => node.data.role === "Searcher",
      );
      const waveCapacity = searchCapacity(strategy, agentBudget);
      const dispatched = new Set<string>();
      type SearchCompletion = { node: ResearchNode; error?: unknown };
      const inFlight = new Map<string, Promise<SearchCompletion>>();
      const nextReadySearch = () =>
        searches.find(
          (node) =>
            !dispatched.has(node.id) &&
            !outputs.has(node.id) &&
            (parents.get(node.id) ?? []).every((parent) => outputs.has(parent)),
        );
      if (nextReadySearch()) {
        signal.throwIfAborted();
        await options.waitForNext?.(signal);
        signal.throwIfAborted();
        let initialFill = true;
        while (true) {
          let node = nextReadySearch();
          while (node && inFlight.size < waveCapacity) {
            if (!initialFill) await options.waitForNext?.(signal);
            signal.throwIfAborted();
            if (!visible.has(node.id)) {
              visible.add(node.id);
              publish();
            }
            dispatched.add(node.id);
            const startedNode = node;
            // Settle every job even after cancellation, so late rejections are handled.
            inFlight.set(
              node.id,
              executeNode(node, true).then(
                () => ({ node: startedNode }),
                (error: unknown) => ({ node: startedNode, error }),
              ),
            );
            node = nextReadySearch();
          }
          initialFill = false;
          if (!inFlight.size) break;
          const settled = await Promise.race(inFlight.values());
          signal.throwIfAborted();
          inFlight.delete(settled.node.id);
          if ("error" in settled) {
            firstSearchError ??=
              settled.error instanceof Error
                ? settled.error
                : new Error("The search failed.");
            const note =
              "Search unavailable: " +
              settled.node.data.label +
              ". No findings for this task. Explicitly flag this gap and do not infer missing results.";
            outputs.set(settled.node.id, note);
            missing.add(settled.node.id);
            limitations.add(note);
          }
        }
      }

      if (
        firstSearchError &&
        !successfulSearches &&
        !workflow.nodes.some(
          (n) => n.data.role === "Searcher" && !outputs.has(n.id),
        )
      )
        throw firstSearchError;
      for (const node of ready) {
        if (node.data.role !== "Searcher") await executeNode(node);
      }
    }
    return workflow;
  } finally {
    acceptingSearches = false;
  }
}

import {
  studioStrategy,
  strategyNodePrompt,
  type StudioStrategy,
} from "../studioStrategy";
import {
  createNode,
  executionOrder,
  roles,
  type Role,
  type Workflow,
} from "./workflow";
import type { CanvasApiProviderId } from "./backend";
import type { NodePerformance } from "./PerformancePanel";

export type ModelProfileId = "local" | "api";
export type ModelProfile = {
  id: ModelProfileId;
  model: string;
  server?: string;
  provider?: CanvasApiProviderId;
  configId?: string;
};
export function requestedWorkers(question: string): number | undefined {
  const match =
    question.match(
      /\b(\d+)\s*(?:sub[ -]?agents?|search\s+agents?|searchers?)\b/i,
    ) ||
    question.match(
      /(\d+)\s*(?:个|名)?\s*(?:搜索代理|搜索智能体|子代理|子智能体)/,
    );
  return match ? Number(match[1]) : undefined;
}

function requestedReaders(question: string) {
  const match = question.match(
    /(\d+)\s*(?:(?:sub[ -]?agents?|agents?)\s*)?(?:for\s+)?(?:verify|review|checking)\b/i,
  );
  return match ? Number(match[1]) : undefined;
}

export function validateAgentBudget(question: string, agentBudget?: number) {
  if (agentBudget === undefined) return;
  if (!Number.isInteger(agentBudget) || agentBudget < 1 || agentBudget > 64)
    throw new Error("Choose a whole number from 1 to 64.");
  const searchers = requestedWorkers(question) ?? 1;
  const readers = requestedReaders(question) ?? 0;
  const minimum = searchers <= 1 && !readers ? 1 : searchers + readers + 2;
  if (agentBudget < minimum)
    throw new Error(
      "Your requested search and review roles need at least " +
        minimum +
        " agents including planning and writing. Increase the budget or change the question.",
    );
}

// Small runs use a fixed topology so a planner cannot consume the last slot.
export function compactWorkflow(
  question: string,
  title: string,
  model: string,
  agentBudget: 1 | 2,
  strategy: StudioStrategy = "ebd",
): Workflow {
  strategy = studioStrategy(strategy);
  const report = createNode("Writer", "report", agentBudget === 2 ? 310 : 0, 0);
  report.data = {
    ...report.data,
    label:
      agentBudget === 1 ? "Research and write report" : "Write final report",
    prompt:
      agentBudget === 1
        ? "Find relevant sources and write a final report with citations and limitations."
        : "Answer the research question using the findings. Cite sources and state limitations.",
    model,
  };
  const search = createNode("Searcher", "search", 0, 0);
  search.data = {
    ...search.data,
    model,
    label: "Find sources",
    searchQuery: question.replace(/\s+/g, " ").trim().slice(0, 160),
    prompt:
      "Find reliable sources for all parts of the research request. Keep source URLs and identify gaps.",
  };
  for (const node of [report, search])
    node.data.prompt = strategyNodePrompt(
      "Research request:\n" + question + "\n\nTask:\n" + node.data.prompt,
      strategy,
    );
  return {
    version: 1,
    question,
    title,
    nodes: agentBudget === 1 ? [report] : [search, report],
    edges:
      agentBudget === 1
        ? []
        : [
            {
              id: "search>report",
              source: "search",
              target: "report",
              type: "smoothstep",
            },
          ],
  };
}
export function modelPlanToWorkflow(
  raw: unknown,
  question: string,
  title: string,
  model: string,
): Workflow {
  const plan = raw as { tasks?: unknown[] };
  if (
    !plan ||
    !Array.isArray(plan.tasks) ||
    plan.tasks.length < 1 ||
    plan.tasks.length > 64
  )
    throw new Error("The model must return 1–64 tasks. Canvas unchanged.");
  const edges: Workflow["edges"] = [];
  const nodes = plan.tasks.map((value: unknown) => {
    const t = value as {
      id: string;
      role: Role;
      label: string;
      instruction: string;
      dependsOn: string[];
      searchQuery?: unknown;
    };
    if (
      !t ||
      typeof t.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(t.id) ||
      !roles.includes(t.role) ||
      typeof t.label !== "string" ||
      !t.label.trim() ||
      t.label.length > 120 ||
      typeof t.instruction !== "string" ||
      !t.instruction.trim() ||
      t.instruction.length > 10000 ||
      !Array.isArray(t.dependsOn) ||
      t.dependsOn.some((id) => typeof id !== "string") ||
      new Set(t.dependsOn).size !== t.dependsOn.length
    )
      throw new Error(
        "The model returned an incomplete task. Canvas unchanged.",
      );
    for (const source of t.dependsOn)
      edges.push({
        id: `${source}>${t.id}`,
        source,
        target: t.id,
        type: "smoothstep",
      });
    const node = createNode(t.role, t.id, 0, 0);
    node.data = {
      ...node.data,
      label: t.label,
      description: t.instruction.slice(0, 160),
      prompt: `Research request:\n${question}\n\nTask:\n${t.instruction}`,
      model,
      ...(t.role === "Searcher" &&
      typeof t.searchQuery === "string" &&
      t.searchQuery.trim().length > 0 &&
      t.searchQuery.trim().length <= 160 &&
      !/[\u0000-\u001f\u007f]/.test(t.searchQuery)
        ? { searchQuery: t.searchQuery.trim() }
        : {}),
    };
    return node;
  });
  if (new Set(nodes.map((n) => n.id)).size !== nodes.length)
    throw new Error("The model repeated a task ID. Canvas unchanged.");
  const count = requestedWorkers(question);
  if (
    count !== undefined &&
    nodes.filter((n) => n.data.role === "Searcher").length !== count
  )
    throw new Error(
      `The model did not supply the requested ${count} search agents. Canvas unchanged. Try again.`,
    );
  const secondary = requestedReaders(question);
  if (
    secondary !== undefined &&
    nodes.filter((n) => n.data.role === "Reader").length !== secondary
  )
    throw new Error(
      "The requested " +
        secondary +
        " reading tasks were not supplied. Canvas unchanged. Try planning again.",
    );
  const order = executionOrder(nodes, edges);
  const depths = new Map<string, number>();
  const rows = new Map<number, number>();
  for (const id of order) {
    const parents = edges.filter((e) => e.target === id);
    const depth = parents.length
      ? 1 + Math.max(...parents.map((e) => depths.get(e.source)!))
      : 0;
    depths.set(id, depth);
    const row = rows.get(depth) || 0;
    rows.set(depth, row + 1);
    nodes.find((n) => n.id === id)!.position = { x: depth * 310, y: row * 230 };
  }
  return { version: 1, question, title, nodes, edges };
}
// Only spelling/representation changes are allowed here; graph validation stays strict.
function normalizePlan(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const plan = raw as Record<string, unknown>;
  if (!Array.isArray(plan.tasks)) return raw;
  return {
    ...plan,
    tasks: plan.tasks.map((value) => {
      if (!value || typeof value !== "object") return value;
      const task = { ...value } as Record<string, unknown>;
      for (const [field, aliases] of Object.entries({
        id: ["taskId", "task_id"],
        label: ["title", "name"],
        instruction: ["prompt", "instructions"],
        dependsOn: ["dependencies", "depends_on"],
      })) {
        const present = [field, ...aliases].filter(
          (key) => task[key] !== undefined,
        );
        if (present.length === 1) task[field] = task[present[0]];
        // Conflicting aliases are ambiguous, even when a canonical field exists.
        if (
          present.length > 1 &&
          present.some(
            (key) =>
              JSON.stringify(task[key]) !== JSON.stringify(task[present[0]]),
          )
        )
          throw new Error("Ambiguous task fields.");
      }
      const id = (v: unknown) =>
        typeof v === "number" && Number.isSafeInteger(v) && v >= 0
          ? String(v)
          : typeof v === "string"
            ? v.trim()
            : v;
      task.id = id(task.id);
      if (typeof task.role === "string")
        task.role =
          roles.find(
            (role) =>
              role.toLowerCase() === (task.role as string).trim().toLowerCase(),
          ) ?? task.role;
      if (task.dependsOn === undefined) task.dependsOn = [];
      if (
        typeof task.dependsOn === "string" ||
        typeof task.dependsOn === "number"
      )
        task.dependsOn = [task.dependsOn];
      if (Array.isArray(task.dependsOn))
        task.dependsOn = task.dependsOn.map(id);
      if (typeof task.label === "string")
        task.label = task.label.trim().slice(0, 120);
      return task;
    }),
  };
}

function safeFallback(
  question: string,
  title: string,
  model: string,
  budget?: number,
): Workflow {
  const readers = requestedReaders(question) ?? 0;
  const explicit = requestedWorkers(question);
  const available = (budget ?? 8) - 2 - readers;
  // Only used if the model's plan cannot be repaired. Keep small requests small.
  const comparison =
    /\b(?:compare|comparison|versus|vs|differences?|contrast)\b|比较|对比|区别/iu.test(
      question,
    );
  const multiple =
    /[?？].+\S|\b(?:and (?:how|what|why|which)|tradeoffs?|limitations?|risks?)\b|以及|分别|优缺点|风险/iu.test(
      question,
    );
  const count =
    explicit ?? Math.min(available, 1 + Number(comparison) + Number(multiple));
  const purposes = [
    [
      "Primary sources",
      "Find authoritative sources to answer the original research request directly and establish its scope.",
    ],
    [
      "Empirical evidence",
      "Find empirical studies, measurements, and documented results that directly address the original research request.",
    ],
    [
      "Limitations and counterevidence",
      "Investigate limitations, bias, conflicting findings, and counterevidence relevant to the original research request.",
    ],
    [
      "Independent comparison",
      "Find independent comparative evaluations and explain where findings vary by context for the original research request.",
    ],
    [
      "Historical context",
      "Compare dated records to identify changes in the subject over time.",
    ],
    [
      "Practical examples",
      "Look for documented examples that show how the findings apply in practice.",
    ],
    [
      "Measurement methods",
      "Examine how the main results were measured and which assumptions affect them.",
    ],
    [
      "Additional perspectives",
      "Identify differing perspectives from the groups most affected by the question.",
    ],
  ];
  if (count < 1 || count > purposes.length || count > available)
    throw new Error(
      "A replacement plan cannot satisfy the requested roles within this budget. Try planning again.",
    );
  // Hosted fallback indexes retain only a few leading keywords. Put the
  // distinct search angle first, followed by subject terms rather than agent setup.
  const queryStop = new Set(
    (
      "the and for that this are you your which what where how when why would can should could from with " +
      "about into recent recently latest today last month year week days best buy any these over past " +
      "look find sources source report research search serach results news updates current write give tell " +
      "compare explain get show please list summarize summary using only other more most final agent agents single writing direct identify investigate explore analyze gather evaluate top performing comparison performance overview analysis trends " +
      "use searcher searchers sub subagent subagents to of is a an i want need request question original exact verbatim preserve review checking verify"
    ).split(/\s+/),
  );
  const topicTerms = [
    ...new Set(question.match(/[\p{L}\p{N}]+/gu) || []),
  ].filter(
    (term) =>
      !queryStop.has(term.toLowerCase()) &&
      (term.length >= 3 ||
        /^(ai|uk|us|ml|ev)$/i.test(term) ||
        /\p{Script=Han}/u.test(term)) &&
      !/^\d+$/.test(term),
  );
  const searches = purposes.slice(0, count).map(([label, instruction], i) => ({
    id: `search${i + 1}`,
    role: "Searcher",
    label,
    searchQuery: [label.split(" ")[0], ...topicTerms, label]
      .join(" ")
      .slice(0, 160),
    instruction:
      instruction + " Preserve source URLs and identify evidence gaps.",
    dependsOn: [] as string[],
  }));
  const reviews = Array.from({ length: readers }, (_, i) => ({
    id: `review${i + 1}`,
    role: "Reader",
    label: `Verify evidence ${i + 1}`,
    instruction: `Independently verify the collected evidence against the original request; review source support, disagreements, and limitations. Review partition ${i + 1} of ${readers}.`,
    dependsOn: searches.map((s) => s.id),
  }));
  return modelPlanToWorkflow(
    {
      tasks: [
        ...searches,
        ...reviews,
        {
          id: "report",
          role: "Writer",
          label: "Write final report",
          instruction:
            "Answer the original research request using the collected evidence. Respect every original constraint, cite sources, distinguish evidence from inference, and disclose limitations and unresolved gaps.",
          dependsOn: (reviews.length ? reviews : searches).map((s) => s.id),
        },
      ],
    },
    question,
    title,
    model,
  );
}

export async function requestModelPlan(
  question: string,
  title: string,
  signal: AbortSignal,
  profile?: ModelProfileId,
  configId?: string,
  requestId?: string,
  agentBudget?: number,
  strategy: StudioStrategy = "ebd",
  maxOutputTokens?: number,
) {
  strategy = studioStrategy(strategy);
  validateAgentBudget(question, agentBudget);
  const response = await fetch("/api/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      question,
      profile,
      configId,
      requestId,
      maxOutputTokens,
      agentBudget,
      strategy,
    }),
    signal,
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error || "Planner unavailable. Canvas unchanged.");
  if (signal.aborted) throw new DOMException("Planning aborted", "AbortError");
  if (data.error || data.refusal || data.rejected)
    throw new Error(
      String(
        data.error ||
          data.refusal ||
          "Planner rejected the request. Canvas unchanged.",
      ),
    );
  let workflow: Workflow;
  let planNotice: string | undefined;
  try {
    const normalized = normalizePlan(data.plan);
    workflow = modelPlanToWorkflow(normalized, question, title, data.model);
    const endings = workflow.nodes.filter(
      (n) => !workflow.edges.some((e) => e.source === n.id),
    );
    if (!endings.length || endings.some((n) => n.data.role !== "Writer"))
      throw new Error("Missing final Writer.");
    if (agentBudget !== undefined && workflow.nodes.length + 1 > agentBudget)
      throw new Error("Plan exceeds budget.");
    if (JSON.stringify(normalized) !== JSON.stringify(data.plan))
      planNotice =
        "Normalized task fields to match the workflow format and validated the graph.";
  } catch {
    workflow = safeFallback(question, title, data.model, agentBudget);
    planNotice =
      "The model returned an unusable plan. Studio used a deterministic replacement plan for this run.";
  }
  workflow = {
    ...workflow,
    nodes: workflow.nodes.map((node) => ({
      ...node,
      data: {
        ...node.data,
        prompt: strategyNodePrompt(node.data.prompt, strategy),
      },
    })),
  };
  return {
    workflow,
    model: String(data.model),
    performance: data.performance as NodePerformance | undefined,
    planNotice,
  };
}

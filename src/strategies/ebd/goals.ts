/**
 * The goal table (design sections 6, 10 and 11): building it from the analysis
 * of the request, readiness, the code-computed order, settling goals, making goals
 * moot, the stop rules and the tree metrics. Pure functions; no model calls.
 */
import type { Analysis, AnalysisQuestion } from "./analysis.js";
import type { EbdOptions } from "./options.js";
import { isPlanned, isSettled, type Conflict, type EbdState, type Goal, type GoalKind, type Origin, type Tree, type Verdict } from "./state.js";

const DEFINE = new Set(["T1", "T2", "T3", "T6"]);

/** Section 6.3: kind from the template, and settle for a goal created to settle a conflict. */
export function kindOf(template: string, verifies: string[], settles: string | null): GoalKind {
  if (settles) return "settle";
  if (template === "T7" || verifies.length) return "verify";
  return DEFINE.has(template) ? "define" : "relate";
}

const KIND_ORDER: Record<GoalKind, number> = { settle: 0, verify: 0, define: 1, relate: 2 };

/** Level 1–4 (section 6.3). Completing goals are level 4 whatever their kind, settle goals included (section 9). */
export function levelOf(kind: GoalKind, need: Goal["need"]): number {
  if (need === "completing") return 4;
  if (kind === "settle") return 1;
  return 1 + KIND_ORDER[kind];
}

export function newGoal(fields: {
  id: string;
  text: string;
  objectIds: string[];
  template: string;
  guideline: string;
  need: Goal["need"];
  dependsOn?: string[];
  verifies?: string[];
  doneWhen: string;
  sourceHints?: string[];
  origin: Origin;
  depth: number;
  leadsTo?: string[];
  createdRound: number;
  settles?: string | null;
}): Goal {
  const verifies = fields.verifies ?? [];
  const kind = kindOf(fields.template, verifies, fields.settles ?? null);
  return {
    id: fields.id,
    text: fields.text,
    objectIds: fields.objectIds,
    template: fields.template,
    guideline: fields.guideline,
    need: fields.need,
    dependsOn: fields.dependsOn ?? [],
    verifies,
    doneWhen: fields.doneWhen,
    sourceHints: fields.sourceHints ?? [],
    kind,
    level: levelOf(kind, fields.need),
    origin: fields.origin,
    depth: fields.depth,
    leadsTo: fields.leadsTo ?? [],
    status: "open",
    attempts: 0,
    createdRound: fields.createdRound,
    servedRounds: [],
    settledRound: null,
    missing: [],
    partsMet: 0,
    partsTotal: 0,
    metParts: [],
    failedAttempts: 0,
    evidence: [],
    verdicts: {},
    settles: fields.settles ?? null,
    waitingOn: null,
    retryNote: null,
  };
}

/** One goal per search question of the analysis; synthesis questions stay in the analysis (section 6). */
export function goalsFromAnalysis(a: Analysis): Goal[] {
  return a.questions
    .filter((q) => q.route === "search")
    .map((q) =>
      newGoal({
        id: q.id,
        text: q.text,
        objectIds: q.object_ids,
        template: q.template,
        guideline: q.guideline,
        need: q.need,
        dependsOn: q.depends_on,
        verifies: q.verifies,
        doneWhen: q.done_when,
        sourceHints: q.source_hints,
        origin: { type: "request" },
        depth: 0,
        createdRound: 1,
      }),
    );
}

export function synthesisQuestions(a: Analysis): AnalysisQuestion[] {
  return a.questions.filter((q) => q.route === "synthesis");
}

/** The next free Q number: new goals continue the analysis numbering. */
export function nextGoalId(state: Pick<EbdState, "analysis" | "goals">): string {
  const used = [...state.analysis.questions.map((q) => q.id), ...state.goals.map((g) => g.id)].map((id) => Number(id.slice(1)) || 0);
  return `Q${Math.max(0, ...used) + 1}`;
}

// ---------------------------------------------------------------- readiness and order

/** Section 6.2: every goal it depends on is settled. With premiseFirst (L-7) a verification goal does not wait. */
export function isReady(goal: Goal, byId: Map<string, Goal>, options: Pick<EbdOptions, "maxAttempts" | "premiseFirst">): boolean {
  if (goal.status !== "open" || goal.attempts >= options.maxAttempts) return false;
  if (options.premiseFirst && goal.kind === "verify" && isPlanned(goal)) return true;
  return goal.dependsOn.every((d) => {
    const dep = byId.get(d);
    return !dep || isSettled(dep);
  });
}

/** Unsettled necessary goals and synthesis questions that depend on the goal, directly or through other goals. */
export function reach(goal: Goal, state: Pick<EbdState, "goals" | "analysis">): number {
  const dependents = new Map<string, string[]>();
  const add = (from: string, to: string) => dependents.set(from, [...(dependents.get(from) ?? []), to]);
  for (const g of state.goals) {
    for (const d of g.dependsOn) add(d, g.id);
    for (const t of g.leadsTo) add(g.id, t);
  }
  for (const q of synthesisQuestions(state.analysis)) for (const d of q.depends_on) add(d, q.id);
  const byId = new Map(state.goals.map((g) => [g.id, g]));
  const seen = new Set<string>();
  const stack = [...(dependents.get(goal.id) ?? [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(dependents.get(id) ?? []));
  }
  return [...seen].filter((id) => {
    const g = byId.get(id);
    return g ? g.need === "necessary" && !isSettled(g) : true;
  }).length;
}

/** Constraint relations into the goal's objects whose constraining object is still undefined (Wang & Zeng 2009, Table 2). */
export function undefinedConstraints(goal: Goal, state: Pick<EbdState, "goals" | "analysis">): number {
  const objects = new Map(state.analysis.rom.objects.map((o) => [o.id, o]));
  const defined = new Set(state.goals.filter((g) => g.status === "answered").flatMap((g) => g.objectIds));
  return state.analysis.rom.relations.filter(
    (r) => r.type === "constraint" && goal.objectIds.includes(r.to) && objects.get(r.from)?.status === "needs_question" && !defined.has(r.from),
  ).length;
}

export type Ranked = { goal: Goal; reach: number; undefinedConstraints: number };

/**
 * Section 6.3: level, then reach, undefined constraints, depth, attempts, age, table order.
 * For a plan, break ties within a level and kind by serving planned goals
 * before proposals and first attempts before retries within each group.
 */
export function rankReady(state: EbdState, options: EbdOptions): Ranked[] {
  const byId = new Map(state.goals.map((g) => [g.id, g]));
  const order = new Map(state.goals.map((g, i) => [g.id, i]));
  return state.goals
    .filter((g) => isReady(g, byId, options))
    .map((goal) => ({ goal, reach: reach(goal, state), undefinedConstraints: undefinedConstraints(goal, state) }))
    .sort(
      (a, b) =>
        a.goal.level - b.goal.level ||
        KIND_ORDER[a.goal.kind] - KIND_ORDER[b.goal.kind] ||
        // An unanswered requirement precedes a newly proposed detail at the same level.
        (state.map ? Number(isPlanned(b.goal)) - Number(isPlanned(a.goal)) : 0) ||
        (state.map ? a.goal.attempts - b.goal.attempts : 0) ||
        b.reach - a.reach ||
        b.undefinedConstraints - a.undefinedConstraints ||
        a.goal.depth - b.goal.depth ||
        a.goal.attempts - b.goal.attempts ||
        a.goal.createdRound - b.goal.createdRound ||
        order.get(a.goal.id)! - order.get(b.goal.id)!,
    );
}

/**
 * Section 25: a goal that settles a disagreement and that a part of the answer waits behind. A goal
 * judged conflicting waits for its outcome (`waitingOn`), and a necessary goal that is still open
 * cannot be asked before that goal is settled. Serving the settle goal is then the way to the part of
 * the answer behind it, so it keeps its place in a follow-up round.
 */
export function gatesAnswer(goal: Goal, state: Pick<EbdState, "goals">, options: Pick<EbdOptions, "maxAttempts" | "premiseFirst">): boolean {
  if (!goal.settles) return false;
  const waiting = new Set(state.goals.filter((w) => w.waitingOn === goal.id && w.status === "conflicting").map((w) => w.id));
  if (!waiting.size) return false;
  const byId = new Map(state.goals.map((g) => [g.id, g]));
  return state.goals.some((d) => d.need === "necessary" && d.status === "open" && d.dependsOn.some((id) => waiting.has(id)) && !isReady(d, byId, options));
}

/** The ready necessary goal that has waited longest since it was created or last served (the reserve slot). */
export function longestWaiting(ranked: Ranked[]): Goal | null {
  const waitingSince = (g: Goal) => Math.max(g.createdRound, ...g.servedRounds);
  const necessary = ranked.map((r) => r.goal).filter((g) => g.need === "necessary");
  if (!necessary.length) return null;
  return necessary.reduce((best, g) => (waitingSince(g) < waitingSince(best) ? g : best));
}

// ---------------------------------------------------------------- settling

export function settle(goal: Goal, status: Goal["status"], round: number): void {
  goal.status = status;
  goal.settledRound = isSettledStatus(status) ? round : null;
}

function isSettledStatus(status: Goal["status"]): boolean {
  return status === "answered" || status === "exhausted" || status === "disputed" || status === "moot";
}

/**
 * A failed or unproductive attempt: re-queue, or exhaust after maxAttempts. An exhausted goal's
 * unjudged claims are unsettled (section 10.1), unless every attempt failed: then nothing was
 * checked, and the claims keep no verdict (live failure test, 2026-11-05: "unsettled" made the
 * writer say the evidence does not establish that EBD exists).
 */
export function requeueOrExhaust(goal: Goal, round: number, maxAttempts: number, note: string | null): "requeued" | "exhausted" {
  if (goal.attempts >= maxAttempts) {
    settle(goal, "exhausted", round);
    if (goal.failedAttempts < goal.attempts) for (const claim of goal.verifies) goal.verdicts[claim] ??= "unsettled";
    return "exhausted";
  }
  goal.status = "open";
  goal.retryNote = note;
  return "requeued";
}

/** Verdict on each assumption, from the settled goals' verdicts on it: contradicted wins over unsettled, which wins over supported. */
export function assumptionVerdicts(state: Pick<EbdState, "analysis" | "goals">, settledOnly = true): Record<string, Verdict | null> {
  const out: Record<string, Verdict | null> = {};
  for (const x of state.analysis.assumptions) {
    const verdicts = state.goals.filter((g) => (!settledOnly || isSettled(g)) && g.verdicts[x.id]).map((g) => g.verdicts[x.id]!);
    out[x.id] = verdicts.includes("contradicted") ? "contradicted" : verdicts.includes("unsettled") ? "unsettled" : verdicts.includes("supported") ? "supported" : null;
  }
  return out;
}

/**
 * The objects a contradicted assumption refutes: those of its relations, except the relations
 * and objects that a supported assumption shares. "NASA launched the telescope in 2018" is
 * contradicted while "NASA launched the telescope" holds, so only "2018" is refuted (Lab 4,
 * 2026-10-26). Settled goals' verdicts by default; briefs also use the latest judgments.
 */
export function refutedObjects(state: Pick<EbdState, "analysis" | "goals"> & Partial<Pick<EbdState, "premises">>, verdicts = assumptionVerdicts(state)): Set<string> {
  const a = state.analysis;
  const relations = new Map(a.rom.relations.map((r) => [r.id, r]));
  const ends = (ids: string[]) => ids.flatMap((id) => (relations.has(id) ? [relations.get(id)!.from, relations.get(id)!.to] : []));
  // Section 27: a claim taken as given holds like a supported one, unless the evidence contradicted it.
  const given = new Set((state.premises?.given ?? []).map((g) => g.id));
  const held = new Set(a.assumptions.filter((x) => verdicts[x.id] === "supported" || (given.has(x.id) && verdicts[x.id] !== "contradicted")).flatMap((x) => x.relation_ids));
  const heldObjects = new Set(ends([...held]));
  const refuted = new Set<string>();
  for (const x of a.assumptions.filter((y) => verdicts[y.id] === "contradicted")) {
    for (const o of ends(x.relation_ids.filter((id) => !held.has(id)))) if (!heldObjects.has(o)) refuted.add(o);
  }
  return refuted;
}

/**
 * Section 10.2: when an assumption is contradicted, the goals that rely on it become moot.
 * A goal relies on it when it depends, directly or through other goals, on a goal whose
 * claims were all contradicted. When that goal also checked a claim that held, only the
 * dependents about a refuted object rely on it: in the Lab 4 telescope run, the question
 * about NASA's purposes was dropped although only the year was wrong.
 */
export function mootDependents(state: EbdState, round: number): string[] {
  const verdicts = assumptionVerdicts(state);
  const contradicted = new Set(Object.entries(verdicts).filter(([, v]) => v === "contradicted").map(([id]) => id));
  if (!contradicted.size) return [];
  const checking = state.goals.filter((g) => g.verifies.some((v) => contradicted.has(v)));
  const whole = new Set(checking.filter((g) => g.verifies.every((v) => contradicted.has(v))).map((g) => g.id));
  const partly = new Set(checking.filter((g) => !whole.has(g.id)).map((g) => g.id));
  const refuted = refutedObjects(state);
  const roots = new Set([...whole, ...partly]);
  const relies = new Set<string>();
  // Goals that depend, directly or through other goals, on a goal that checked a claim that held too.
  const below = new Set<string>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const g of state.goals) {
      if (roots.has(g.id)) continue;
      if (!below.has(g.id) && g.dependsOn.some((d) => partly.has(d) || below.has(d))) {
        below.add(g.id);
        changed = true;
      }
      if (relies.has(g.id)) continue;
      const onWhole = g.dependsOn.some((d) => whole.has(d) || relies.has(d));
      const onRefuted = below.has(g.id) && g.objectIds.some((o) => refuted.has(o));
      if (onWhole || onRefuted) {
        relies.add(g.id);
        changed = true;
      }
    }
  }
  const mooted: string[] = [];
  for (const g of state.goals) {
    if (relies.has(g.id) && !isSettled(g)) {
      settle(g, "moot", round);
      mooted.push(g.id);
    }
  }
  return mooted;
}

// ---------------------------------------------------------------- stop rules

/** Is the conflict about a necessary goal, or about an object of one? */
export function onNecessary(conflict: Conflict, goals: Goal[]): boolean {
  return goals.some((g) => g.need === "necessary" && (g.id === conflict.about || g.objectIds.includes(conflict.about)));
}

/** Exhaustion and unresolved disputes end attempts but do not fulfil a requirement. */
export function isComplete(state: EbdState): { complete: boolean; reason: string } {
  const open = state.goals.filter((g) => g.need === "necessary" && !isSettled(g));
  const unresolved = state.goals.filter((g) => g.need === "necessary" && (g.status === "exhausted" || g.status === "disputed"));
  // An assumption still needs a verdict while a goal that verifies it is unsettled; one whose checks all became moot does not block.
  const verdicts = assumptionVerdicts(state);
  const unjudged = state.analysis.assumptions
    .filter((x) => verdicts[x.id] === null && state.goals.some((g) => g.verifies.includes(x.id) && !isSettled(g)))
    .map((x) => x.id);
  // A disagreement whose settle goal is completing decides no claim and holds up no goal (section 9); if the run stops first, the writer presents both sides.
  const completingSettle = new Set(state.goals.filter((g) => g.settles && g.need === "completing").map((g) => g.id));
  const conflicts = state.conflicts.filter((c) => c.status === "open" && onNecessary(c, state.goals) && !(c.settleGoal && completingSettle.has(c.settleGoal)));
  const parts = [
    open.length ? `necessary goals open: ${open.map((g) => g.id).join(", ")}` : "",
    unresolved.length ? `necessary goals unresolved: ${unresolved.map((g) => `${g.id} (${g.status})`).join(", ")}` : "",
    unjudged.length ? `assumptions without a verdict: ${unjudged.join(", ")}` : "",
    conflicts.length ? `open conflicts on necessary goals: ${conflicts.map((c) => c.id).join(", ")}` : "",
  ].filter(Boolean);
  return { complete: parts.length === 0, reason: parts.length ? parts.join("; ") : "all applicable requirements are answered and no blocking checks or conflicts remain" };
}

/** Progress a round made on necessary goals: settled or with more parts met. */
export type RoundProgress = { settled: string[]; advanced: string[]; newConflicts: number; newNecessary: number; anyFailed: boolean };

/**
 * Section 11, "saturated": no necessary goal settled or advanced, no new conflict and no new
 * necessary goal. A round in which any researcher failed never counts: its goals wait for a
 * retry, so the round says nothing about what the web holds (Lab 5 review, change 8).
 */
export function isSaturated(p: RoundProgress): boolean {
  return !p.anyFailed && p.settled.length === 0 && p.advanced.length === 0 && p.newConflicts === 0 && p.newNecessary === 0;
}

/** A goal that ran out of attempts only because its researchers failed: a failure, not an absence of sources. */
export function endedByFailures(goal: Goal): boolean {
  return goal.status === "exhausted" && goal.attempts > 0 && goal.failedAttempts >= goal.attempts;
}

/**
 * A conflicting goal whose settle goal has settled settles with it: answered when the settle goal
 * answered, disputed otherwise. A safety net for every path that settles a settle goal, so no goal
 * stays "conflicting" behind a settle goal that will never be served again (Lab 4 flight run).
 */
export function releaseWaiting(state: Pick<EbdState, "goals">, round: number): string[] {
  const out: string[] = [];
  const byId = new Map(state.goals.map((g) => [g.id, g]));
  for (const g of state.goals) {
    if (g.status !== "conflicting" || !g.waitingOn) continue;
    const settleGoal = byId.get(g.waitingOn);
    if (settleGoal && !isSettled(settleGoal)) continue;
    const how = settleGoal?.status === "answered" ? "answered" : "disputed";
    settle(g, how, round);
    if (settleGoal) g.evidence = [...new Set([...g.evidence, ...settleGoal.evidence])];
    // As in resolveSettle: only the claim the disagreement decided changes.
    for (const claim of (settleGoal?.verifies ?? []).filter((c) => g.verifies.includes(c))) {
      const verdict = how === "answered" ? (settleGoal!.verdicts[claim] ?? g.verdicts[claim]) : "unsettled";
      if (verdict) g.verdicts[claim] = verdict;
    }
    out.push(`${g.id}: ${how} after ${g.waitingOn} ${settleGoal ? `ended ${settleGoal.status}` : "was missing"}`);
  }
  return out;
}

// ---------------------------------------------------------------- tree metrics (H-9)

export function treeMetrics(goals: Goal[]): Tree {
  const count = (keys: (string | number | null)[]) =>
    keys.reduce<Record<string, number>>((acc, k) => {
      if (k === null) return acc;
      acc[String(k)] = (acc[String(k)] ?? 0) + 1;
      return acc;
    }, {});
  return {
    goals: goals.length,
    byOrigin: count(goals.map((g) => g.origin.type)),
    byDepth: count(goals.map((g) => g.depth)),
    byStatus: count(goals.map((g) => g.status)),
    createdPerRound: count(goals.map((g) => g.createdRound)),
    settledPerRound: count(goals.map((g) => g.settledRound)),
    maxDepth: Math.max(0, ...goals.map((g) => g.depth)),
  };
}

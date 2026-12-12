import { useEffect, useRef, useState, useMemo } from "react";
import {
  Activity,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Clock3,
  Download,
  FileText,
  Layers,
  Minus,
  Moon,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  Plus,
  Search,
  Square,
  SquarePen,
  Sun,
  Trash2,
  Pin,
  UsersRound,
  Workflow as WorkflowIcon,
  X,
} from "lucide-react";
import { ResearchMarkdown } from "./ResearchMarkdown";
import {
  deleteHistoryRun,
  historyChangedKey,
  historyKey,
  readHistory,
  saveHistoryRun,
  pinHistoryRun,
} from "./runHistory";
import {
  validateAgentBudget,
  type ModelProfile,
  type ModelProfileId,
} from "./aiPlanner";
import type { StudioStrategy } from "../studioStrategy";
import type {
  CanvasApiAccount,
  CanvasApiAccountMutation,
  CanvasApiConfig,
  CanvasApiProvider,
  LocalServer,
  LocalModelSelection,
} from "./backend";
import { CanvasModelSettings } from "./CanvasModelSettings";
import { canvasReports, checkCanvasReport, recordedSourceUrls } from "./canvasReport";
import { runLiveWorkflow } from "./liveExecution";
import { runNativeResearch } from "./nativeRun";
import { LiveWorkflow } from "./LiveWorkflow";
import { Inspector } from "./Inspector";
import { blockedQuestion } from "../studioGuardrails";
import { containsSensitive, redactSensitive } from "../../src/core/sensitive";
import { reportRelease } from "./reportRelease";
import { hasSourceLink, inputCitationNotice } from "./guardedReport";
import { runUsage, type UsageRoute } from "./runUsage";
import { PanelDivider, usePanelSizes } from "./PanelDivider";
import { strategyConcurrency } from "../searchCapacity";
import { OutputLimitPicker, useOutputLimit } from "./OutputLimitPicker";
import { usePerformanceSnapshot } from "./PerformancePanel";
import { parseWorkflow, type RunEvent, type Workflow } from "./workflow";
import "./StudioPanels.css";

type Mode =
  | "idle"
  | "planning"
  | "running"
  | "paused"
  | "complete"
  | "stopped"
  | "failed";
type RunSettings = UsageRoute & {
  strategy?: StudioStrategy;
  nativeProfile?: string;
  agentBudget?: number;
  model?: string;
  maxOutputTokens?: number;
};
type ModelCatalog = {
  profiles: ModelProfile[];
  defaultProfile: ModelProfileId | null;
  localServers?: LocalServer[];
  apiProviders?: CanvasApiProvider[];
  apiAccounts?: CanvasApiAccount[];
  apiConfig?: CanvasApiConfig;
  error?: string;
};
type Scene = {
  workflow: Workflow | null;
  visibleIds: string[];
  events: RunEvent[];
};
type SavedRun = Omit<Scene, "workflow" | "visibleIds"> &
  RunSettings & {
    id: string;
    date: string;
    workflow: Workflow;
    visibleIds?: string[];
    status: string;
    created?: number;
    pinned?: boolean;
  };
type ActiveRun = {
  id: string;
  controller: AbortController;
  scene: Scene;
  paused: boolean;
  addSearch?: (instruction: string) => void;
  resume?: () => void;
};

const title = "INSE 691 Project";
const emptyScene: Scene = { workflow: null, visibleIds: [], events: [] };
const historyPageSize = 20;
const questionKey = "inse691-live-question";

function readQuestion(): string {
  try {
    const draft = localStorage.getItem(questionKey);
    if (draft !== null) return draft;
    const previous = JSON.parse(
      localStorage.getItem("ebd-studio-workflow-v1") || "null",
    );
    return typeof previous?.question === "string" ? previous.question : "";
  } catch {
    return "";
  }
}

function downloadReport(text: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/markdown;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "research-report.md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function waitForResume(active: ActiveRun, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!active.paused) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const clear = () => {
      signal.removeEventListener("abort", abort);
      active.resume = undefined;
    };
    const abort = () => {
      clear();
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    active.resume = () => {
      clear();
      resolve();
    };
  });
}

function useCompactScreen() {
  const [compact, setCompact] = useState(
    () => window.matchMedia("(max-width: 1100px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1100px)");
    const update = () => setCompact(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return compact;
}

function BudgetPicker({
  strategy,
  value,
  onChange,
  native,
  locked,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  native: boolean;
  strategy: StudioStrategy;
  locked: boolean;
  error: string;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const max = native ? 12 : 64;
  const label = native ? "Researcher budget" : "Agent budget";
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  const change = (n: number) =>
    onChange(String(Math.min(max, Math.max(1, Math.floor(n)))));
  return (
    <div className="budget-wrap" ref={wrap}>
      <button
        className="budget-button"
        ref={trigger}
        disabled={locked}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title={label}
        aria-label={label + " " + value}
      >
        <UsersRound size={15} />
        {value || "–"}
        <ChevronUp size={12} />
      </button>
      {open && !locked && (
        <div className="budget-pop">
          <label htmlFor="run-budget">{label}</label>
          <div className="budget-step">
            <button
              aria-label="Decrease budget"
              onClick={() => change(Number(value) - 1)}
              disabled={Number(value) <= 1}
            >
              <Minus size={14} />
            </button>
            <input
              id="run-budget"
              type="number"
              min={1}
              max={max}
              step={1}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !error) {
                  setOpen(false);
                  trigger.current?.focus();
                }
              }}
            />
            <button
              aria-label="Increase budget"
              onClick={() => change(Number(value) + 1)}
              disabled={Number(value) >= max}
            >
              <Plus size={14} />
            </button>
          </div>
          <div className="budget-presets">
            {(native ? [1, 3, 6, 12] : [1, 4, 8, 12, 24]).map((n) => (
              <button
                key={n}
                aria-pressed={Number(value) === n}
                onClick={() => {
                  change(n);
                  setOpen(false);
                  trigger.current?.focus();
                }}
              >
                {n}
              </button>
            ))}
          </div>
          <p>
            {error ||
              (native
                ? "Max. 12 researchers across all rounds. Planning and writing are separate."
                : "Max. 64 agents. Includes planning, reviews and the final report across all rounds.")}
          </p>
          {!error && (
            <p>
              {strategy === "ebd" ? "EBD" : "Baseline"} runs up to{" "}
              {strategyConcurrency(strategy)} independent searches at once,
              subject to the remaining budget.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Report({ scene }: { scene: Scene }) {
  const [pending, setPending] = useState<string>();
  const inputNotice = useMemo(
    () => inputCitationNotice(scene.workflow, scene.events),
    [scene.workflow, scene.events],
  );
  const reports = canvasReports(scene.workflow, scene.events);
  const recorded = useMemo(() => recordedSourceUrls(scene.events), [scene.events]);
  const limited = scene.events.some(
    (event) => event.partial || event.status === "failed",
  );
  const notices = [
    ...new Set(
      scene.events.flatMap((event) =>
        event.status === "failed"
          ? ["Missing step: " + event.label + "."]
          : event.notice
            ? [event.notice]
            : [],
      ),
    ),
  ];
  if (inputNotice) notices.unshift(inputNotice);
  const checks = checkCanvasReport(scene.workflow, scene.events);
  const scopes = new Set(
    scene.events
      .map((e) => e.sourceScope)
      .filter((value): value is string => Boolean(value)),
  );
  const sourceNotes = [
    [...scopes].some((s) => s.includes("news headlines only")) &&
      "News search returned headlines and dates only. Check full articles before drawing conclusions.",
    [...scopes].some((s) => s.startsWith("Bundled ")) &&
      "This run used bundled reference material when live search was unavailable.",
    [...scopes].some((s) => s.startsWith("Wikipedia ·")) &&
      "Wikipedia search supplied background excerpts only.",
    [...scopes].some((s) => s.startsWith("Crossref ·")) &&
      "Crossref supplied publication metadata and available abstracts.",
  ]
    .filter(Boolean)
    .join(" ");

  const markdown = [
    sourceNotes && "> " + sourceNotes,
    limited && "> Limited report: evidence gaps remain.",
    ...notices.map((notice) => "> " + notice),
    ...reports.map((r) => r.message),
  ].filter(Boolean).join("\n\n");
  const evidenceGap = limited || notices.length > 0 || Boolean(sourceNotes) ||
    checks.some((check) => check.status !== "Pass");
  const release = reportRelease(markdown, evidenceGap);
  const reviewing = release.action === "Review" && pending === markdown;
  function requestDownload(approval?: string) {
    const decision = reportRelease(markdown, evidenceGap, approval);
    setPending(decision.action === "Review" ? markdown : undefined);
    if (decision.action === "Allow") downloadReport(markdown);
  }

  return (
    <div className="report-scroll">
      <article className="report-paper">
        <div className="report-title">
          <h2>Final report{limited ? " · Limited" : ""}</h2>
          <button disabled={release.action === "Block" || reviewing} onClick={() => requestDownload()}>
            <Download size={14} /> {release.action === "Review" ? "Review export" : "Markdown"}
          </button>
        </div>
        {release.action === "Block" && (
          <div className="release-check" role="alert"><strong>Export blocked</strong> {release.detail}</div>
        )}
        {reviewing && (
          <div className="release-check" role="group" aria-label="Review Markdown export">
            <strong>Approval required</strong>
            <p>{release.detail}</p>
            {checks.filter((c) => c.status !== "Pass").map((c) => <p key={c.label}>{c.detail}</p>)}
            <div className="guard-actions">
              <button onClick={() => requestDownload(pending)}>Approve &amp; download</button>
              <button onClick={() => setPending(undefined)}>Cancel</button>
            </div>
          </div>
        )}
        {sourceNotes && <blockquote>{sourceNotes}</blockquote>}
        {limited && (
          <blockquote>
            Limited report: evidence gaps remain. Review the limitations before
            relying on the conclusions.
          </blockquote>
        )}
        {notices.map((notice) => (
          <blockquote key={notice}>{notice}</blockquote>
        ))}
        <details className="report-quality">
          <summary>
            Report checks · {checks.filter((c) => c.status === "Pass").length}/
            {checks.length} passed
          </summary>
          {checks.map((check) => (
            <p key={check.label}>
              <b>
                {check.label} · {check.status}
              </b>
              <br />
              {check.detail}
            </p>
          ))}
          <p>Read the sources to verify the claims.</p>
        </details>
        {reports.map((result) => (
          <ResearchMarkdown key={result.id} text={redactSensitive(result.message)} recorded={recorded} />
        ))}
      </article>
    </div>
  );
}

const titles = {
  idle: "Ready",
  planning: "Planning",
  running: "Running",
  paused: "Paused",
  stopped: "Stopped",
  failed: "Failed",
  complete: "Complete",
};
const strategyLabel = (strategy?: StudioStrategy) =>
  strategy === "ebd" ? "EBD" : strategy === "baseline" ? "Baseline" : "Studio";
function sessionSettings(record: SavedRun): RunSettings {
  return {
    profile: record.profile,
    keySource: record.keySource,
    apiSearch: record.apiSearch,
    strategy: record.strategy,
    nativeProfile: record.nativeProfile,
    agentBudget: record.agentBudget,
    maxOutputTokens: record.maxOutputTokens,
    model:
      record.model ??
      record.events.find((event) => event.details?.model)?.details?.model,
  };
}

export default function StudioApp() {
  const offline = window.location.protocol === "file:";
  const compact = useCompactScreen();
  const [left, setLeft] = useState(!compact);
  const [right, setRight] = useState(!compact);
  const panels = usePanelSizes(left, right);
  const lastPanel = useRef<"left" | "right">("right");
  const [tab, setTab] = useState<"timeline" | "attributes">("timeline");
  const [selected, setSelected] = useState<string>();
  const [activeId, setActiveId] = useState<string>();
  const [settings, setSettings] = useState<RunSettings>();
  const [reportOpen, setReportOpen] = useState(false);
  const [reportPromptOpen, setReportPromptOpen] = useState(false);
  const [guardrailsOpen, setGuardrailsOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [finding, setFinding] = useState(false);
  const [strategy, setStrategy] = useState<StudioStrategy>("ebd");
  const [nativeProfiles, setNativeProfiles] = useState<string[]>([]);
  const [nativeProfile, setNativeProfile] = useState<string>();
  const [nativeBudget, setNativeBudget] = useState("6");
  const [budget, setBudget] = useState("10");
  const [maxOutputTokens, setMaxOutputTokens] = useOutputLimit();
  const [extra, setExtra] = useState(false);
  const [composerHidden, setComposerHidden] = useState(false);
  const [extraSearch, setExtraSearch] = useState("");
  const [extraError, setExtraError] = useState("");
  const editor = useRef<HTMLTextAreaElement>(null);
  const [question, setQuestion] = useState(readQuestion);
  const [scene, setScene] = useState(emptyScene);
  const [mode, setMode] = useState<Mode>("idle");
  const [message, setMessage] = useState("");
  const [runs, setRuns] = useState<SavedRun[]>([]);
  const [historyLimit, setHistoryLimit] = useState(historyPageSize);
  const [deleteId, setDeleteId] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const historyVersion = useRef(0);
  const unsaved = useRef(new Map<string, SavedRun>());
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [catalogError, setCatalogError] = useState(false);
  const [profileId, setProfileId] = useState<ModelProfileId | null>(null);
  const [useApiSearchForLocal, setUseApiSearchForLocal] = useState(false);
  const activeRef = useRef<ActiveRun | null>(null);
  const mounted = useRef(false);
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem("inse691-studio-theme") !== "light";
    } catch {
      return true;
    }
  });
  const selectedProfile = catalog?.profiles.find((p) => p.id === profileId);
  const apiProfile = catalog?.profiles.find((p) => p.id === "api");
  const localSearchId =
    profileId === "local" && useApiSearchForLocal
      ? apiProfile?.configId
      : undefined;
  const native = Boolean(nativeProfile);
  const budgetInput = native ? nativeBudget : budget;
  const agentBudget = Number(budgetInput);
  let budgetError = "";
  try {
    if (native) {
      if (!Number.isInteger(agentBudget) || agentBudget < 1 || agentBudget > 12)
        throw new Error("Choose 1–12 researchers.");
    } else validateAgentBudget(question, agentBudget);
  } catch (cause) {
    budgetError = (cause as Error).message;
  }
  const telemetry = usePerformanceSnapshot(
    native ? undefined : selectedProfile?.id,
  );
  const locked = ["planning", "running", "paused"].includes(mode);
  const questionBlock = !locked
    ? (question && !question.trim() ? "Guardrail · Enter a nonblank research question." : blockedQuestion(question))
    : undefined;
  const canStart = Boolean(
    !questionBlock &&
    (native ? nativeProfiles.includes(nativeProfile!) : selectedProfile) &&
    question.trim() &&
    question.length <= 6000 &&
    !budgetError &&
    !locked,
  );
  const modelAvailability =
    offline || catalogError
      ? "Model service offline"
      : catalog
        ? "Select model"
        : "Loading models…";
  const activeModel =
    nativeProfile || selectedProfile?.model || modelAvailability;
  useEffect(() => {
    if (compact && left && right) {
      if (lastPanel.current === "left") setRight(false);
      else setLeft(false);
    }
  }, [compact, left, right]);
  useEffect(() => {
    const abort = new AbortController();
    void fetch("/api/engine", { signal: abort.signal })
      .then((r) => r.json())
      .then((data) => {
        if (!abort.signal.aborted && Array.isArray(data.liveProfiles))
          setNativeProfiles(
            data.liveProfiles.filter(
              (id: string) => id === "haiku" || id === "luna",
            ),
          );
      })
      .catch(() => {});
    return () => abort.abort();
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeRef.current?.controller.abort();
    };
  }, []);
  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    void fetch("/api/planner", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Model settings unavailable.");
        return (await response.json()) as ModelCatalog;
      })
      .then((info) => {
        if (controller.signal.aborted) return;
        setCatalog(info);
        setProfileId(info.defaultProfile ?? info.profiles[0]?.id ?? null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setCatalogError(true);
      });
    return () => controller.abort();
  }, [offline]);
  useEffect(() => {
    try {
      if (containsSensitive(question)) localStorage.removeItem(questionKey);
      else localStorage.setItem(questionKey, question);
    } catch {}
  }, [question]);
  async function refreshRuns() {
    const version = ++historyVersion.current;
    try {
      const saved = await readHistory<SavedRun>();
      if (mounted.current && version === historyVersion.current)
        setRuns([...Array.from(unsaved.current.values()).reverse(),
          ...saved.filter((r) => !unsaved.current.has(r.id))]);
    } catch {
      if (mounted.current && version === historyVersion.current)
        setMessage("Could not read saved runs. Check browser storage permissions.");
    }
  }
  useEffect(() => {
    void refreshRuns();
    const syncRuns = (event: StorageEvent) => {
      if (event.key === historyKey || event.key === historyChangedKey || event.key === null)
        void refreshRuns();
    };
    window.addEventListener("storage", syncRuns);
    return () => window.removeEventListener("storage", syncRuns);
  }, []);
  useEffect(() => {
    setHistoryLimit(historyPageSize);
    setDeleteId(undefined);
  }, [filter, finding, left, activeId]);
  useEffect(() => {
    try {
      localStorage.setItem("inse691-studio-theme", dark ? "dark" : "light");
    } catch {}
  }, [dark]);

  async function saveModel(
    input: CanvasApiAccountMutation | LocalModelSelection,
  ) {
    const response = await fetch("/api/planner", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const info = (await response.json()) as ModelCatalog;
    if (!response.ok)
      throw new Error(info.error || "Could not update model settings.");
    setUseApiSearchForLocal(
      input.action === "select-local" && Boolean(input.searchAccountId),
    );
    setCatalog(info);
    setProfileId(input.action === "select-local" ? "local" : "api");
    setNativeProfile(undefined);
    setMessage("");
  }

  const visible = useMemo(() => {
    const ids = new Set(scene.visibleIds);
    return {
      nodes: scene.workflow?.nodes.filter((n) => ids.has(n.id)) ?? [],
      edges:
        scene.workflow?.edges.filter(
          (e) => ids.has(e.source) && ids.has(e.target),
        ) ?? [],
    };
  }, [scene.workflow, scene.visibleIds]);
  const reports = canvasReports(scene.workflow, scene.events);
  const free = Math.max(
    0,
    (settings?.agentBudget ?? 0) - (scene.workflow?.nodes.length ?? 0),
  );
  const canAdd = Boolean(
    locked &&
    activeRef.current?.addSearch &&
    free &&
    !visible.nodes.some(
      (n) =>
        n.data.role === "Writer" &&
        !scene.workflow?.edges.some((e) => e.source === n.id),
    ),
  );
  const latest = new Map(scene.events.map((e) => [e.nodeId, e]));
  const recordedModels = [
    ...new Set(
      scene.events.flatMap((event) =>
        event.details?.model ? [event.details.model] : [],
      ),
    ),
  ];
  const runModel =
    recordedModels.join(" / ") ||
    settings?.model ||
    (scene.workflow ? "Model not recorded" : activeModel);
  const searching = visible.nodes.filter(
    (node) =>
      node.data.role === "Searcher" &&
      latest.get(node.id)?.status === "running",
  ).length;
  const completed = visible.nodes.filter(
    (n) => latest.get(n.id)?.status === "done",
  ).length;
  const hasFailure = scene.events.some((e) => e.status === "failed");
  const current =
    selected ??
    visible.nodes.find((n) => latest.get(n.id)?.status === "running")?.id ??
    scene.events.at(-1)?.nodeId;
  const counted = settings?.nativeProfile
    ? visible.nodes.filter((n) => n.data.role === "Searcher").length
    : visible.nodes.length;
  const statusText =
    mode === "complete" &&
    (hasFailure || scene.events.some((event) => event.partial))
      ? "Complete with gaps"
      : titles[mode];
  const actualStrategy = settings?.strategy ?? strategy;
  const focusEditor = () =>
    requestAnimationFrame(() => editor.current?.focus());
  function selectNode(id: string) {
    setSelected(id);
    setTab("attributes");
    lastPanel.current = "right";
    setRight(true);
    if (compact) setLeft(false);
  }
  function resetView() {
    setComposerHidden(false);
    setReportOpen(false);
    setReportPromptOpen(false);
    setGuardrailsOpen(false);
    setSelected(undefined);
    setTab("timeline");
    setMessage("");
    setExtra(false);
    setExtraSearch("");
    setExtraError("");
    if (compact) {
      setLeft(false);
      setRight(false);
    }
  }
  function newSession() {
    if (activeRef.current) return;
    resetView();
    setActiveId(undefined);
    setSettings(undefined);
    setMode("idle");
    setQuestion("");
    setScene(emptyScene);
    setFinding(false);
    setFilter("");
    focusEditor();
  }
  function openRun(row: SavedRun) {
    if (activeRef.current) return;
    setDeleteId(undefined);
    try {
      const workflow = parseWorkflow(JSON.stringify(row.workflow));
      workflow.question = row.workflow.question;
      resetView();
      setActiveId(row.id);
      setSettings(sessionSettings(row));
      setQuestion(workflow.question);
      if (row.strategy) setStrategy(row.strategy);
      if (row.agentBudget)
        (row.nativeProfile ? setNativeBudget : setBudget)(
          String(row.agentBudget),
        );
      setScene({
        workflow,
        events: row.events,
        visibleIds: row.visibleIds ?? workflow.nodes.map((n) => n.id),
      });
      setMode(
        row.status === "complete"
          ? "complete"
          : row.status === "failed"
            ? "failed"
            : "stopped",
      );
    } catch {
      setMessage("Could not open this session.");
    }
  }
  async function togglePin(row: SavedRun) {
    try {
      await pinHistoryRun(row.id, !row.pinned);
      await refreshRuns();
    } catch {
      setMessage("Could not update this pin. Check browser storage permissions.");
    }
  }
  async function removeRun(row: SavedRun) {
    if (deleting || activeRef.current || deleteId !== row.id) return;
    setDeleting(true);
    try {
      if (!unsaved.current.has(row.id)) await deleteHistoryRun(row.id);
      unsaved.current.delete(row.id);
      setDeleteId(undefined);
      setRuns((prev) => prev.filter((item) => item.id !== row.id));
      if (activeId === row.id && !activeRef.current) {
        resetView();
        setActiveId(undefined);
        setSettings(undefined);
        setScene(emptyScene);
        setMode("idle");
        setQuestion((draft) => draft === row.workflow.question ? "" : draft);
      }
      await refreshRuns();
    } catch {
      setMessage("Could not delete this run. Check browser storage permissions.");
    } finally {
      setDeleting(false);
    }
  }
  function addSearch() {
    if (!extraSearch.trim() || !canAdd || !activeRef.current?.addSearch) return;
    try {
      activeRef.current.addSearch(extraSearch);
      setExtra(false);
      setExtraSearch("");
      setExtraError("");
    } catch (cause) {
      setExtraError((cause as Error).message);
    }
  }
  function pause() {
    const run = activeRef.current;
    if (!run || !(mode === "running" || mode === "paused")) return;
    run.paused = !run.paused;
    if (!run.paused) run.resume?.();
    setMode(run.paused ? "paused" : "running");
  }
  async function start() {
    if (!canStart || activeRef.current) return;
    const active: ActiveRun = {
      id: crypto.randomUUID(),
      controller: new AbortController(),
      scene: emptyScene,
      paused: false,
    };
    const accountId = catalog?.apiConfig?.accountId;
    const config: RunSettings = {
      profile: native ? undefined : selectedProfile?.id,
      keySource:
        !native && selectedProfile?.id === "api" && selectedProfile.provider
          ? accountId?.startsWith("env:")
            ? "Environment key"
            : accountId
              ? "Saved account"
              : "Session key"
          : undefined,
      apiSearch: Boolean(!native && localSearchId),
      agentBudget,
      strategy,
      model: activeModel,
      nativeProfile,
      maxOutputTokens,
    };
    activeRef.current = active;
    resetView();
    setComposerHidden(true);
    setActiveId(active.id);
    setSettings(config);
    setScene(emptyScene);
    setMode(!native && agentBudget > 2 ? "planning" : "running");
    const signal = active.controller.signal;
    const publish = (next: Scene) => {
      active.scene = next;
      if (mounted.current && activeRef.current === active) setScene(next);
    };
    const shared = {
      question,
      strategy,
      maxOutputTokens,
      signal,
      onGraph: (workflow: Workflow, visibleIds: string[]) =>
        publish({ ...active.scene, workflow, visibleIds }),
      onEvent: (event: RunEvent) =>
        publish({ ...active.scene, events: [...active.scene.events, event] }),
    };
    let result: Mode = "complete";
    try {
      if (nativeProfile)
        await runNativeResearch({
          ...shared,
          profile: nativeProfile,
          researchers: agentBudget,
        });
      else if (selectedProfile)
        await runLiveWorkflow({
          ...shared,
          title,
          profile: selectedProfile,
          agentBudget,
          searchConfigId: localSearchId,
          waitForNext: () => waitForResume(active, signal),
          onSearchReady: (add) => {
            active.addSearch = add;
          },
          onPlanned: () => {
            if (mounted.current) setMode("running");
          },
        });
      signal.throwIfAborted();
    } catch (cause) {
      result = signal.aborted ? "stopped" : "failed";
      const reason = signal.aborted
        ? "Research stopped."
        : cause instanceof Error
          ? cause.message
          : "The research run failed.";
      const openSteps = Array.from(
        new Map(active.scene.events.map((e) => [e.nodeId, e])).values(),
      ).filter((e) => e.status === "running");
      for (const item of openSteps)
        shared.onEvent({
          ...item,
          id: crypto.randomUUID(),
          time: new Date().toISOString(),
          status: signal.aborted ? "idle" : "failed",
          message: reason,
        });
      if (mounted.current) setMessage(reason);
    } finally {
      if (activeRef.current === active) activeRef.current = null;
      if (mounted.current) {
        setMode(result);
        setExtra(false);
        if (active.scene.workflow) {
          const record: SavedRun = {
            ...config,
            model:
              [
                ...new Set(
                  active.scene.events.flatMap((event) =>
                    event.details?.model ? [event.details.model] : [],
                  ),
                ),
              ].join(" / ") || config.model,
            id: active.id,
            created: Date.now(),
            date: new Date().toLocaleString(),
            workflow: active.scene.workflow,
            visibleIds: active.scene.visibleIds,
            events: active.scene.events,
            status: result,
          };
          try {
            await saveHistoryRun(record);
            if (mounted.current) await refreshRuns();
          } catch {
            unsaved.current.set(record.id, record);
            setRuns((prev) => [record, ...prev.filter((r) => r.id !== record.id)]);
            setMessage(
              "This run is only in memory. Browser storage is unavailable or full. Download the report before leaving.",
            );
          }
        }
      }
    }
  }

  const inputExtra = extra && canAdd;
  const inputBlock = inputExtra ? blockedQuestion(extraSearch) : questionBlock;
  const pendingCitation = !locked && !message && !inputBlock && hasSourceLink(question)
    && (scene.workflow?.question !== question || !reports.length);
  const reading = reportOpen && reports.length > 0 && !locked;
  const collapsed = reading ? !reportPromptOpen : locked && composerHidden && !inputExtra;
  const toggleLabel = collapsed ? "Show research question" : "Hide research question";
  const matching = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return runs;
    return runs.filter((r) => [
      r.workflow.question, r.model, strategyLabel(r.strategy), r.status, r.date,
      r.pinned ? "pinned" : "",
      r.status === "complete" && r.events.some((e) => e.partial || e.status === "failed")
        ? "with gaps" : "",
    ].some((value) => value?.toLowerCase().includes(query)));
  }, [runs, filter]);
  const statusHint = locked
    ? inputExtra
      ? "Additional search · " + free + " slots available"
      : mode === "paused"
        ? "Paused between tasks"
        : <span className="running-shine">Research is running</span>
    : native
      ? "LangGraph · " +
        agentBudget +
        " researchers · API usage may incur charges"
      : !selectedProfile
        ? "Choose a model to start"
        : profileId === "api"
          ? "Studio · API model and provider search"
          : "Studio · Local model · " +
            (localSearchId
              ? (apiProfile?.provider ?? "API") + " web search"
              : "Public web search");
  const toggleLeft = () => {
    if (!left) lastPanel.current = "left";
    setLeft(!left);
    if (compact && !left) setRight(false);
  };
  const toggleRight = () => {
    if (!right) lastPanel.current = "right";
    setRight(!right);
    if (compact && !right) setLeft(false);
  };
  return (
    <div
      className="research-studio"
      style={panels.style}
      data-theme={dark ? "dark" : "light"}
      data-panel-open={left || right}
      onKeyDown={(e) => {
        if (
          e.key === "Escape" &&
          compact &&
          !e.defaultPrevented &&
          !(e.target as Element).closest(".canvas-model-settings")
        ) {
          setRight(false);
          setLeft(false);
        }
      }}
    >
      {left && (
        <aside id="session-panel" className="session-nav" aria-label="Sessions">
          <div className="nav-brand">
            <span className="brand-mark">
              <Layers size={18} strokeWidth={2} />
            </span>
            <b>Research Studio</b>
            <button
              className="icon-action"
              onClick={toggleLeft}
              title="Collapse sessions"
              aria-label="Collapse sessions"
            >
              <PanelLeft size={16} />
            </button>
          </div>
          <div className="new-session">
            <button
              className="new-session-btn"
              disabled={locked}
              onClick={newSession}
            >
              <SquarePen size={15} />
              New session
            </button>
          </div>
          <div className="recent-title">
            <h2>Recent runs</h2>
            <button
              className="icon-action"
              onClick={() => {
                setFinding(!finding);
                setFilter("");
              }}
              aria-label={finding ? "Close session search" : "Search sessions"}
              title={finding ? "Close session search" : "Search sessions"}
            >
              {finding ? <X size={14} /> : <Search size={14} />}
            </button>
          </div>
          {finding && (
            <input
              className="filter-runs"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Question, model, strategy or status"
              aria-label="Search recent runs"
              autoFocus
            />
          )}
          <nav className="session-rows" aria-label="Saved runs" onKeyDown={(event) => {
            if (event.key === "Escape" && !deleting) setDeleteId(undefined);
          }}>
            {locked && (
              <div className="session-entry is-current">
                <Activity size={14} />
                <span>
                  <strong>{question}</strong>
                  <small>
                    {strategyLabel(strategy)} · {statusText}
                  </small>
                </span>
              </div>
            )}
            {matching.slice(0, historyLimit).map((row) => {
              const usage = row.nativeProfile
                ? undefined
                : runUsage(row.events, row);
              const Icon =
                row.status === "failed"
                  ? CircleAlert
                  : row.status === "complete"
                    ? Check
                    : Clock3;
              return (
                <div key={row.id} className="saved-session">
                <button
                  disabled={locked || deleting}
                  className={
                    "session-entry" + (activeId === row.id ? " is-current" : "")
                  }
                  onClick={() => openRun(row)}
                  title={
                    usage
                      ? [
                          usage.source,
                          row.model,
                          usage.counts,
                          row.workflow.question,
                        ]
                          .filter(Boolean)
                          .join("\n")
                      : row.workflow.question
                  }
                  aria-current={activeId === row.id ? "page" : undefined}
                >
                  <Icon size={14} className={"session-" + row.status} />
                  <span>
                    <strong>{row.workflow.question}</strong>
                    <small>
                      {unsaved.current.has(row.id) && "Not saved · "}
                      {strategyLabel(row.strategy)} ·{" "}
                      {row.created
                        ? new Date(row.created).toLocaleString(undefined, {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : row.date}
                      {row.status === "complete" &&
                      row.events.some(
                        (event) => event.partial || event.status === "failed",
                      )
                        ? " · With gaps"
                        : ""}
                    </small>
                  </span>
                </button>
                {!locked && (deleteId === row.id ? (
                  <div className="session-confirm" role="group" aria-label="Delete saved run">
                    <span>Delete this run from this browser?</span>
                    <button autoFocus disabled={deleting} onClick={() => setDeleteId(undefined)}>Cancel</button>
                    <button className="confirm-delete" disabled={deleting} onClick={() => void removeRun(row)}>Delete</button>
                  </div>
                ) : (
                  <>
                  {!unsaved.current.has(row.id) && (
                    <button className="session-pin" title={row.pinned ? "Unpin run" : "Pin run"}
                      disabled={deleting} aria-pressed={Boolean(row.pinned)}
                      aria-label={(row.pinned ? "Unpin run: " : "Pin run: ") + row.workflow.question + " · " + row.date}
                      onClick={() => void togglePin(row)}>
                      <Pin size={14} fill={row.pinned ? "currentColor" : "none"} />
                    </button>
                  )}
                  <button className="session-delete" title="Delete run" disabled={deleting}
                    aria-label={"Delete run: " + row.workflow.question + " · " + row.date}
                    onClick={() => setDeleteId(row.id)}>
                    <Trash2 size={14} />
                  </button>
                  </>
                ))}
                </div>
              );
            })}
            {matching.length > historyLimit && (
              <button className="session-more" onClick={() => setHistoryLimit((n) => n + historyPageSize)}>
                Show earlier runs ({matching.length - historyLimit})
              </button>
            )}
            {!matching.length && !locked && (
              <p className="session-empty">
                {filter
                  ? "No matching sessions."
                  : "Your recent runs will appear here."}
              </p>
            )}
          </nav>
        </aside>
      )}

      {left && <PanelDivider {...panels.props("left")} />}
      <main className="studio-main">
        {locked && (
          <div className="research-backdrop" data-paused={mode === "paused"} aria-hidden="true" />
        )}
        <div className="studio-bar">
          <div className="studio-bar-side">
            {!left && (
              <button
                className="icon-action"
                aria-label="Show sessions"
                title="Show sessions"
                aria-expanded={false}
                aria-controls="session-panel"
                onClick={toggleLeft}
              >
                <PanelLeft size={17} />
              </button>
            )}
            <div className="studio-course">
              <strong>INSE 691</strong>
              <span>Group 7</span>
            </div>
          </div>
          <div className="view-tabs">
            <button
              aria-pressed={!reportOpen}
              onClick={() => {
                setReportOpen(false);
                setReportPromptOpen(false);
              }}
            >
              <WorkflowIcon size={15} />
              <span>Workflow</span>
            </button>
            {reports.length > 0 && (
              <button
                aria-pressed={reportOpen}
                onClick={() => setReportOpen(true)}
              >
                <FileText size={15} />
                <span>Final report</span>
              </button>
            )}
          </div>
          <div className="studio-bar-side">
            <div className={"run-status state-" + mode} role="status">
              <span />
              {statusText}
            </div>
            <button
              className="icon-action"
              aria-label={
                dark ? "Switch to light theme" : "Switch to dark theme"
              }
              title="Switch theme"
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            {!right && (
              <button
                className="icon-action"
                aria-label="Show inspector"
                title="Show inspector"
                aria-expanded={false}
                aria-controls="inspector-panel"
                onClick={toggleRight}
              >
                <PanelRight size={17} />
              </button>
            )}
          </div>
        </div>

        {scene.workflow && (
          <div className="run-caption">
            <strong title={scene.workflow.question}>
              {scene.workflow.question}
            </strong>
            <div>
              <span>
                {settings?.nativeProfile ? "LangGraph" : "Studio"} ·{" "}
                {strategyLabel(settings?.strategy)}
              </span>
              <span className="run-model" title={runModel}>
                {runModel}
              </span>
              {locked && <span aria-live="polite">{searching} searching</span>}
              <span>
                {counted}
                {settings?.agentBudget ? "/" + settings.agentBudget : ""}{" "}
                {settings?.nativeProfile ? "researchers" : "agents"}
              </span>
              <span>
                {completed} {completed === 1 ? "step" : "steps"} done
              </span>
            </div>
          </div>
        )}
        {reportOpen && reports.length > 0 ? (
          <Report scene={scene} />
        ) : (
          <LiveWorkflow
            key={activeId ?? "blank"}
            {...visible}
            events={scene.events}
            busy={locked}
            stopped={mode === "stopped" || mode === "failed"}
            selectedId={selected}
            onSelect={selectNode}
            onFollow={() => setSelected(undefined)}
            strategy={actualStrategy}
            showExamples={!question.trim()}
            studioBudget={native ? undefined : agentBudget}
            guardrails={guardrailsOpen}
            onGuardrailsChange={setGuardrailsOpen}
            onExample={(q) => {
              setGuardrailsOpen(false);
              setQuestion(q);
              focusEditor();
            }}
          />
        )}

        <div className="composer-zone" hidden={guardrailsOpen} data-collapsed={collapsed} data-reading={reading}>
          <div className="composer-wrap">
            {pendingCitation && !collapsed && (
              <div className="run-message" role="status">
                <CircleAlert size={15} />
                <span>Unverified citation · Research can run. The final report will flag links or numbers missing from this run’s evidence.</span>
              </div>
            )}
            {inputBlock && !collapsed && (
              <div className="run-message error" role="alert">
                <CircleAlert size={15} />
                <span>{inputBlock}</span>
              </div>
            )}
            {!inputBlock && message && (
              <div
                className={"run-message" + (mode === "failed" ? " error" : "")}
                role="alert"
              >
                <CircleAlert size={15} />
                <span>{message}</span>
                <button
                  aria-label="Dismiss message"
                  onClick={() => setMessage("")}
                >
                  <X size={14} />
                </button>
              </div>
            )}
            <div className="composer">
              <textarea
                id="research-prompt"
                hidden={collapsed}
                ref={editor}
                aria-label={
                  inputExtra ? "Additional search" : "Research question"
                }
                rows={2}
                value={inputExtra ? extraSearch : question}
                maxLength={inputExtra ? 500 : 6000}
                readOnly={locked && !inputExtra}
                placeholder={
                  inputExtra
                    ? "What else should this agent look up?"
                    : "Ask a research question…"
                }
                onChange={(e) => {
                  if (inputExtra) {
                    setExtraSearch(e.target.value);
                    setExtraError("");
                  } else {
                    setQuestion(e.target.value);
                    setMessage("");
                  }
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    if (inputExtra && !inputBlock) addSearch();
                    else if (!locked) void start();
                  }
                }}
              />
              <div className="composer-controls">
                {collapsed && locked && <span className="compact-status">{statusHint}</span>}
                <CanvasModelSettings
                  profiles={catalog?.profiles ?? null}
                  selectedProfile={selectedProfile}
                  modelAvailability={modelAvailability}
                  providers={catalog?.apiProviders ?? []}
                  servers={catalog?.localServers ?? []}
                  accounts={catalog?.apiAccounts ?? []}
                  apiConfig={catalog?.apiConfig}
                  disabled={locked}
                  useApiSearchForLocal={useApiSearchForLocal}
                  nativeProfiles={nativeProfiles}
                  nativeProfile={nativeProfile}
                  onNativeSelect={(p) => {
                    setNativeProfile(p);
                    setMessage("");
                  }}
                  onSave={saveModel}
                  onSelect={(id) => {
                    setNativeProfile(undefined);
                    setProfileId(id);
                    setMessage("");
                  }}
                />
                <div
                  className="strategy-switch"
                  role="group"
                  aria-label="Research strategy"
                >
                  {(["ebd", "baseline"] as const).map((s) => (
                    <button
                      key={s}
                      disabled={locked}
                      aria-pressed={strategy === s}
                      title={
                        s === "ebd"
                          ? "Environment-Based Design"
                          : "Baseline research"
                      }
                      onClick={() => setStrategy(s)}
                    >
                      {strategyLabel(s)}
                    </button>
                  ))}
                </div>
                <BudgetPicker
                  strategy={strategy}
                  value={budgetInput}
                  native={native}
                  onChange={native ? setNativeBudget : setBudget}
                  error={budgetError}
                  locked={locked}
                />
                <OutputLimitPicker
                  value={maxOutputTokens}
                  onChange={setMaxOutputTokens}
                  disabled={locked}
                />
                <div className="run-actions">
                  {(locked || reading) && !inputExtra && (
                    <button
                      type="button"
                      className="composer-toggle"
                      aria-controls="research-prompt"
                      aria-expanded={!collapsed}
                      aria-label={toggleLabel}
                      title={toggleLabel}
                      onClick={() => {
                        if (reading) {
                          setReportPromptOpen(collapsed);
                          if (collapsed) focusEditor();
                        } else setComposerHidden((value) => !value);
                      }}
                    >
                      {collapsed ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                    </button>
                  )}
                  {locked ? (
                    <>
                      {canAdd &&
                        (inputExtra ? (
                          <>
                            <button
                              aria-label="Cancel extra search"
                              onClick={() => setExtra(false)}
                            >
                              <X size={15} />
                            </button>
                            <button
                              title="Add search"
                              aria-label="Add search"
                              disabled={!extraSearch.trim() || Boolean(inputBlock)}
                              onClick={addSearch}
                            >
                              <Check size={16} />
                            </button>
                          </>
                        ) : (
                          <button
                            className="add-task"
                            title="Add search"
                            aria-label="Add search"
                            onClick={() => {
                              setExtra(true);
                              setExtraSearch("");
                              setExtraError("");
                              focusEditor();
                            }}
                          >
                            <Plus size={16} />
                            <span>Add search</span>
                          </button>
                        ))}
                      {!native && mode !== "planning" && (
                        <button
                          title={mode === "paused" ? "Resume" : "Pause"}
                          aria-label={mode === "paused" ? "Resume" : "Pause"}
                          onClick={pause}
                        >
                          {mode === "paused" ? (
                            <Play size={15} />
                          ) : (
                            <Pause size={15} />
                          )}
                        </button>
                      )}
                      <button
                        className="submit-run stop"
                        title="Stop research"
                        aria-label="Stop research"
                        onClick={() => activeRef.current?.controller.abort()}
                      >
                        <Square size={13} fill="currentColor" />
                      </button>
                    </>
                  ) : !collapsed && (
                    <button
                      className="submit-run"
                      title="Start research (Enter)"
                      aria-label="Start research"
                      disabled={!canStart}
                      onClick={() => void start()}
                    >
                      <ArrowUp size={19} strokeWidth={2.3} />
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div className="composer-hint">
              {budgetError || (inputExtra && extraError) ? (
                <span className="hint-error" role="alert">
                  {budgetError || extraError}
                </span>
              ) : (
                <span>{statusHint}</span>
              )}
              {!locked && <span className="key-hint">Enter to run</span>}
            </div>
          </div>
        </div>
      </main>
      {right && <PanelDivider {...panels.props("right")} />}
      {right && (
        <div id="inspector-panel" className="inspector-slot">
          <Inspector
            key={activeId ?? "empty"}
            {...visible}
            events={scene.events}
            selectedId={current}
            route={settings}
            onSelect={selectNode}
            tab={tab}
            onTab={setTab}
            live={locked}
            snapshot={telemetry.data}
            onClose={() => setRight(false)}
            strategy={actualStrategy}
            budget={settings?.agentBudget ?? agentBudget}
            model={runModel}
            native={settings ? Boolean(settings.nativeProfile) : native}
          />
        </div>
      )}
    </div>
  );
}

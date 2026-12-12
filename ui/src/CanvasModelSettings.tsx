import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronUp,
  Cpu,
  Info,
  Pencil,
  Plus,
  Sparkles,
  Waves,
  X,
} from "lucide-react";
import type { ModelProfile, ModelProfileId } from "./aiPlanner";
import { LocalModelForm } from "./LocalModelForm";
import type {
  CanvasApiAccount,
  CanvasApiAccountMutation,
  CanvasApiConfig,
  CanvasApiProvider,
  CanvasApiProviderId,
  LocalServer,
  LocalModelSelection,
} from "./backend";
import "./CanvasModelSettings.css";

type Props = {
  profiles: ModelProfile[] | null;
  selectedProfile?: ModelProfile;
  modelAvailability: string;
  providers: CanvasApiProvider[];
  servers: LocalServer[];
  accounts: CanvasApiAccount[];
  apiConfig?: CanvasApiConfig;
  disabled: boolean;
  useApiSearchForLocal: boolean;
  nativeProfiles: string[];
  nativeProfile?: string;
  onNativeSelect: (profile: string) => void;
  onSelect: (id: ModelProfileId) => void;
  onSave: (
    input: CanvasApiAccountMutation | LocalModelSelection,
  ) => Promise<void>;
};

const providerIcons = { anthropic: Sparkles, openai: Bot, deepseek: Waves };
const nativeHelp =
  "LangGraph runs the official research strategies with their native researcher budget. The Studio researcher limit does not apply.";

export function CanvasModelSettings({
  profiles,
  selectedProfile,
  modelAvailability,
  providers,
  servers,
  accounts = [],
  apiConfig,
  disabled,
  useApiSearchForLocal,
  nativeProfiles,
  nativeProfile,
  onNativeSelect,
  onSelect,
  onSave,
}: Props) {
  const panelId = useId();
  const titleId = useId();
  const keyHelpId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"list" | "account" | "local">("list");
  const [providerId, setProviderId] = useState<CanvasApiProviderId | "">("");
  const [accountId, setAccountId] = useState("");
  const [label, setLabel] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [position, setPosition] = useState({ left: 8, top: 8, maxHeight: 480 });
  const provider = providers.find(({ id }) => id === providerId);
  const providerAccounts = accounts.filter(
    (item) => item.provider === providerId,
  );
  const account = providerAccounts.find(({ id }) => id === accountId);
  const activeAccount = accounts.find(({ id }) => id === apiConfig?.accountId);
  const local = profiles?.find(({ id }) => id === "local");
  const custom = profiles?.find(
    ({ id, provider }) => id === "api" && !provider,
  );
  const canConfigure =
    nativeProfiles.length > 0 ||
    providers.length > 0 ||
    servers.length > 0 ||
    Boolean(custom);
  const accountChanged = Boolean(
    account &&
    !account.isEnv &&
    (account.label !== label.trim() ||
      account.model !== model.trim() ||
      apiKey.trim()),
  );
  const canSave = Boolean(
    provider && label.trim() && model.trim() && (account || apiKey.trim()),
  );
  const currentModel =
    nativeProfile ?? selectedProfile?.model ?? "Choose model";

  function closeSettings(restoreFocus = true) {
    setOpen(false);
    setApiKey("");
    setError("");
    if (restoreFocus) trigger.current?.focus();
  }

  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      const anchor = trigger.current?.getBoundingClientRect();
      const popup = panel.current;
      if (!anchor || !popup) return;
      const viewport = window.visualViewport;
      const leftEdge = viewport?.offsetLeft ?? 0;
      const topEdge = viewport?.offsetTop ?? 0;
      const viewportWidth = viewport?.width ?? window.innerWidth;
      const viewportHeight = viewport?.height ?? window.innerHeight;
      const bottomEdge = topEdge + viewportHeight;
      const above = Math.max(0, anchor.top - topEdge - 16);
      const below = Math.max(0, bottomEdge - anchor.bottom - 16);
      const upwards =
        above >= Math.min(popup.scrollHeight, 300) || above >= below;
      const maxHeight = Math.max(80, Math.min(540, upwards ? above : below));
      const height = Math.min(popup.scrollHeight, maxHeight);
      setPosition({
        left: Math.max(
          leftEdge + 8,
          Math.min(
            anchor.left,
            leftEdge + viewportWidth - popup.offsetWidth - 8,
          ),
        ),
        top: upwards
          ? Math.max(topEdge + 8, anchor.top - height - 8)
          : anchor.bottom + 8,
        maxHeight,
      });
    }
    place();
    const observer = new ResizeObserver(place);
    if (panel.current) observer.observe(panel.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [open, view]);

  useEffect(() => {
    if (!open) return;
    panel.current
      ?.querySelector<HTMLElement>(
        "button:not(:disabled), input:not(:disabled)",
      )
      ?.focus();
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      )
        closeSettings(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeSettings();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, view]);

  useEffect(() => {
    if (disabled) {
      setOpen(false);
      setApiKey("");
    }
  }, [disabled]);

  function loadAccount(
    nextProvider: CanvasApiProvider,
    nextAccount?: CanvasApiAccount,
  ) {
    setProviderId(nextProvider.id);
    setAccountId(nextAccount?.id ?? "");
    setLabel(nextAccount?.label ?? "");
    setModel(nextAccount?.model ?? nextProvider.defaultModel);
    setApiKey("");
    setError("");
    setView("account");
  }

  async function applySelection(
    input: CanvasApiAccountMutation | LocalModelSelection,
    key = "",
  ) {
    if (saving || disabled) return;
    setSaving(true);
    setError("");
    setApiKey("");
    try {
      await onSave(input);
      closeSettings();
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : "Could not update the model settings.";
      setError(key ? message.replaceAll(key, "[API key]") : message);
    } finally {
      setSaving(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!provider || !canSave || saving || disabled) return;
    const key = apiKey.trim();
    const input: CanvasApiAccountMutation =
      account && !accountChanged
        ? { action: "select", accountId: account.id }
        : {
            action: "save",
            provider: provider.id,
            label: label.trim(),
            model: model.trim(),
            ...(account ? { id: account.id } : {}),
            ...(key ? { apiKey: key } : {}),
          };
    void applySelection(input, key);
  }

  const popup = open && (
    <div
      ref={panel}
      id={panelId}
      className="canvas-model-settings"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      style={{
        left: position.left,
        top: position.top,
        maxHeight: position.maxHeight,
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.stopPropagation();
      }}
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget) &&
          !trigger.current?.contains(event.relatedTarget)
        )
          closeSettings(false);
      }}
    >
      <div className="canvas-model-settings-heading">
        <div>
          {view !== "list" && (
            <button
              type="button"
              className="canvas-model-icon-button"
              aria-label="Back to models"
              onClick={() => {
                setView("list");
                setApiKey("");
                setError("");
              }}
              disabled={saving}
            >
              <ArrowLeft size={15} />
            </button>
          )}
          <h2 id={titleId}>
            {view === "list"
              ? "Choose model"
              : view === "local"
                ? "Local model"
                : (provider?.label ?? "API account")}
          </h2>
        </div>
        <button
          type="button"
          className="canvas-model-icon-button"
          aria-label="Close model menu"
          onClick={() => closeSettings()}
        >
          <X size={15} />
        </button>
      </div>
      {view === "list" ? (
        <div className="canvas-model-menu">
          {nativeProfiles.length > 0 && (
            <section aria-label="LangGraph models">
              <div className="canvas-model-group-title">
                <span>LangGraph</span>
                <span
                  className="canvas-model-help"
                  tabIndex={0}
                  role="group"
                  aria-label="About LangGraph"
                  aria-describedby="langgraph-budget-help"
                >
                  <Info size={13} aria-hidden="true" />
                  <span role="tooltip" id="langgraph-budget-help">{nativeHelp}</span>
                </span>
              </div>
              {nativeProfiles.map((profile) => (
                <button
                  type="button"
                  className="canvas-model-row"
                  key={profile}
                  disabled={saving || disabled}
                  aria-pressed={nativeProfile === profile}
                  onClick={() => {
                    onNativeSelect(profile);
                    closeSettings();
                  }}
                >
                  <Sparkles size={16} />
                  <span>
                    <strong>{profile}</strong>
                    <small>Native research strategy</small>
                  </span>
                  {nativeProfile === profile && (
                    <Check size={15} className="canvas-model-check" />
                  )}
                </button>
              ))}
            </section>
          )}
          <section aria-label="Studio models">
            <div className="canvas-model-group-title">
              Studio <span>Local & API</span>
            </div>
            {servers.length > 0 && (
              <button
                type="button"
                className="canvas-model-row"
                disabled={saving || disabled}
                onClick={() => {
                  setView("local");
                  setError("");
                }}
              >
                <Cpu size={16} />
                <span>
                  <strong>Local models</strong>
                  <small>{local?.model ?? "Choose a server and model"}</small>
                </span>
                {!nativeProfile && selectedProfile?.id === "local" && (
                  <Check size={15} className="canvas-model-check" />
                )}
              </button>
            )}
            {accounts.map((item) => {
              const accountProvider = providers.find(
                ({ id }) => id === item.provider,
              );
              const Icon = providerIcons[item.provider];
              return (
                <div className="canvas-model-account-row" key={item.id}>
                  <button
                    type="button"
                    className="canvas-model-row"
                    disabled={saving || disabled}
                    aria-pressed={
                      !nativeProfile &&
                      selectedProfile?.id === "api" &&
                      apiConfig?.accountId === item.id
                    }
                    onClick={() =>
                      void applySelection({
                        action: "select",
                        accountId: item.id,
                      })
                    }
                  >
                    <Icon size={16} />
                    <span>
                      <strong>{item.model}</strong>
                      <small>
                        {accountProvider?.label ?? item.provider} · {item.label}
                      </small>
                    </span>
                    {!nativeProfile &&
                      selectedProfile?.id === "api" &&
                      apiConfig?.accountId === item.id && (
                        <Check size={15} className="canvas-model-check" />
                      )}
                  </button>
                  <button
                    type="button"
                    className="canvas-model-icon-button"
                    title={"Edit " + item.label}
                    aria-label={"Edit " + item.label}
                    disabled={saving || disabled || !accountProvider}
                    onClick={() =>
                      accountProvider && loadAccount(accountProvider, item)
                    }
                  >
                    <Pencil size={14} />
                  </button>
                </div>
              );
            })}
            {custom && (
              <button
                type="button"
                className="canvas-model-row"
                disabled={saving || disabled}
                onClick={() => {
                  onSelect("api");
                  closeSettings();
                }}
              >
                <Bot size={16} />
                <span>
                  <strong>{custom.model}</strong>
                  <small>Custom API</small>
                </span>
              </button>
            )}
            {!accounts.length && !servers.length && !custom && (
              <p className="canvas-model-empty">
                Add an API account to get started.
              </p>
            )}
          </section>
          {providers.length > 0 && (
            <section aria-label="Add API account">
              <div className="canvas-model-group-title">Add account</div>
              <div className="canvas-model-add-providers">
                {providers.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    disabled={saving || disabled}
                    onClick={() => loadAccount(item)}
                  >
                    <Plus size={13} />
                    {item.label}
                  </button>
                ))}
              </div>
            </section>
          )}
          {error && (
            <p className="canvas-model-settings-error" role="alert">
              {error}
            </p>
          )}
          {saving && (
            <small role="status" className="canvas-model-status">
              Switching model…
            </small>
          )}
        </div>
      ) : view === "local" ? (
        <LocalModelForm
          servers={servers}
          current={local}
          providers={providers}
          accounts={accounts}
          searchAccountId={useApiSearchForLocal ? activeAccount?.id : undefined}
          disabled={disabled}
          saving={saving}
          error={error}
          onCancel={() => closeSettings()}
          onSubmit={applySelection}
        />
      ) : (
        <form
          onSubmit={save}
          autoComplete="off"
          className="canvas-account-form"
        >
          <fieldset disabled={saving || disabled}>
            <div className="canvas-account-picker">
              <label>
                Account
                <select
                  value={accountId}
                  onChange={(event) => {
                    if (provider)
                      loadAccount(
                        provider,
                        providerAccounts.find(
                          (item) => item.id === event.target.value,
                        ),
                      );
                  }}
                >
                  {providerAccounts.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                  <option value="">New account</option>
                </select>
              </label>
              <button
                type="button"
                disabled={!provider || !account}
                onClick={() => provider && loadAccount(provider)}
              >
                <Plus size={14} /> Add
              </button>
            </div>
            {!account?.isEnv && (
              <label>
                Account name
                <input
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  placeholder="Personal account"
                  maxLength={60}
                  required
                />
              </label>
            )}
            <label>
              Model ID
              <input
                value={model}
                onChange={(event) => setModel(event.target.value)}
                spellCheck={false}
                maxLength={120}
                readOnly={account?.isEnv}
                required
              />
            </label>
            {account?.isEnv ? (
              <small className="canvas-account-source">
                Configured on the local app server. Add an account to use
                another key.
              </small>
            ) : (
              <label>
                API key
                <input
                  type="password"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  autoComplete="new-password"
                  spellCheck={false}
                  maxLength={1024}
                  aria-describedby={keyHelpId}
                  placeholder={
                    account
                      ? "Saved key · leave blank to keep"
                      : "Enter API key"
                  }
                  required={!account}
                />
                <small id={keyHelpId}>
                  {account
                    ? "The saved key is never displayed."
                    : "Stored by the local app server."}
                </small>
              </label>
            )}
          </fieldset>
          {error && (
            <p className="canvas-model-settings-error" role="alert">
              {error}
            </p>
          )}
          <div className="canvas-model-settings-actions">
            <button
              type="button"
              onClick={() => closeSettings()}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              className="primary"
              type="submit"
              disabled={saving || disabled || !canSave}
            >
              {saving
                ? "Saving…"
                : account && !accountChanged
                  ? "Use account"
                  : "Save and use"}
            </button>
          </div>
        </form>
      )}
    </div>
  );

  return (
    <div className="canvas-model-picker">
      <button
        ref={trigger}
        className="canvas-model-settings-trigger"
        type="button"
        aria-label={"Choose model, current: " + currentModel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={
          currentModel +
          (nativeProfile
            ? " · LangGraph"
            : selectedProfile
              ? " · Studio"
              : " · " + modelAvailability)
        }
        disabled={disabled || !canConfigure}
        onClick={() => {
          if (open) closeSettings();
          else {
            setView("list");
            setError("");
            setOpen(true);
          }
        }}
      >
        <ChevronUp size={14} aria-hidden="true" />
        <span>{currentModel}</span>
      </button>
      {popup &&
        createPortal(
          popup,
          trigger.current?.closest(".research-studio") ?? document.body,
        )}
    </div>
  );
}

import { useEffect, useState, type FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import type { ModelProfile } from "./aiPlanner";
import type {
  CanvasApiAccount,
  CanvasApiProvider,
  LocalModel,
  LocalModelSelection,
  LocalServer,
} from "./backend";

type Props = {
  servers: LocalServer[];
  current?: ModelProfile;
  providers: CanvasApiProvider[];
  accounts: CanvasApiAccount[];
  searchAccountId?: string;
  disabled: boolean;
  saving: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (selection: LocalModelSelection) => Promise<void>;
};

export function LocalModelForm({
  servers,
  current,
  providers,
  accounts,
  searchAccountId,
  disabled,
  saving,
  error,
  onCancel,
  onSubmit,
}: Props) {
  const [server, setServer] = useState(current?.server ?? servers[0]?.id ?? "");
  const [version, refresh] = useState(0);
  const [listing, setListing] = useState<{
    models: LocalModel[];
    error?: string;
  }>();
  const [model, setModel] = useState("");
  const [search, setSearch] = useState(searchAccountId ?? "");

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    async function load() {
      try {
        const response = await fetch(
          "/api/local-models?server=" + encodeURIComponent(server),
          { signal },
        );
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error || "Could not read local models.");
        if (signal.aborted) return;
        const models: LocalModel[] = data.models;
        setListing({ models });
        setModel((previous) => {
          const preferred =
            previous || (current?.server === server ? current.model : "");
          return (
            models.find((item) => item.id === preferred)?.id ??
            models[0]?.id ??
            ""
          );
        });
      } catch (cause) {
        if (signal.aborted) return;
        setListing({
          models: [],
          error:
            cause instanceof Error
              ? cause.message
              : "Cannot list local models.",
        });
      }
    }
    void load();
    return () => controller.abort();
  }, [server, version, current]);

  const selected = listing?.models.find((item) => item.id === model);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (disabled || saving || !selected) return;
    void onSubmit({
      action: "select-local",
      server,
      model,
      ...(search && { searchAccountId: search }),
    });
  }
  return (
    <form className="canvas-account-form" onSubmit={submit}>
      <fieldset disabled={saving || disabled}>
        <div className="canvas-account-picker">
          <label>
            Local server
            <select
              value={server}
              onChange={(event) => {
                setListing(undefined);
                setModel("");
                setServer(event.target.value);
              }}
            >
              {servers.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            aria-label="Refresh local models"
            title="Refresh local models"
            onClick={() => {
              setListing(undefined);
              refresh((value) => value + 1);
            }}
          >
            <RefreshCw size={15} aria-hidden="true" /> Refresh
          </button>
        </div>
        <label>
          Local model
          <select
            disabled={!listing?.models.length}
            value={selected?.id ?? ""}
            onChange={(event) => setModel(event.target.value)}
          >
            {!selected && (
              <option value="">
                {listing ? "No models available" : "Checking server…"}
              </option>
            )}
            {listing?.models.map((item) => (
              <option key={item.id} value={item.id}>
                {item.id}
              </option>
            ))}
          </select>
          <small role="status">
            {!listing
              ? "Reading the server’s model list…"
              : listing.error
                ? listing.error +
                  " Start the service and refresh, or choose another server."
                : !selected
                  ? "This server has no models. Load one and refresh."
                  : [
                      listing.models.length === 1
                        ? "1 model available"
                        : listing.models.length + " models available",
                      selected.context
                        ? selected.context.toLocaleString() + " token context"
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
          </small>
        </label>
        <label>
          Web search
          <select
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          >
            <option value="">Research tool · Public search (auto)</option>
            {providers.flatMap((provider) =>
              accounts
                .filter((account) => account.provider === provider.id)
                .map((account) => (
                  <option key={account.id} value={account.id}>
                    {provider.label} · {account.label}
                  </option>
                )),
            )}
          </select>
          <small>
            {search
              ? "The selected API account receives your question and search tasks. API charges may apply. Planning and writing stay local."
              : "Each Searcher sends its own query to DuckDuckGo and, if needed, Google News, GDELT, Wikipedia or Crossref. No paid API is selected automatically."}
          </small>
        </label>
      </fieldset>
      {error && (
        <p className="canvas-model-settings-error" role="alert">
          {error}
        </p>
      )}
      <div className="canvas-model-settings-actions">
        <button type="button" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button
          type="submit"
          className="primary"
          disabled={disabled || saving || !selected}
        >
          {saving ? "Connecting…" : "Use local model"}
        </button>
      </div>
    </form>
  );
}

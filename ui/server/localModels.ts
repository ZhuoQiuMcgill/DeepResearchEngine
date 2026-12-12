import type { ModelProfile } from "./modelProfiles";

type LocalModel = { id: string; context: number | null };
type LocalServer = {
  id: string;
  label: string;
  base: string;
  key?: string;
  engine?: string;
  thinkingOff?: boolean;
  minimumContext?: number;
  ninfer?: boolean;
};

const presets: LocalServer[] = [
  {
    id: "ninfer",
    label: "NInfer · 18086",
    base: "http://127.0.0.1:18086/v1",
    engine: "ninfer",
    thinkingOff: true,
    minimumContext: 262144,
    ninfer: true,
  },
  {
    id: "llama",
    label: "llama.cpp · 8002",
    base: "http://127.0.0.1:8002/v1",
    engine: "llama",
    thinkingOff: true,
    minimumContext: 262144,
  },
  {
    id: "ollama",
    label: "Ollama · 11434",
    base: "http://127.0.0.1:11434/v1",
    engine: "ollama",
  },
  {
    id: "lmstudio",
    label: "LM Studio · 1234",
    base: "http://127.0.0.1:1234/v1",
    engine: "lmstudio",
  },
];

function endpoint(base: string): URL | undefined {
  try {
    const url = new URL(base);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return;
    url.pathname = url.pathname.replace(/\/+$/, "");
    return url;
  } catch {
    return;
  }
}

function sameEndpoint(left: string, right: string): boolean {
  const normalize = (base: string) => {
    const url = endpoint(base);
    if (!url) return;
    if (
      ["localhost", "[::1]"].includes(url.hostname) ||
      /^127(?:\.\d{1,3}){3}$/.test(url.hostname)
    )
      url.hostname = "127.0.0.1";
    return url.href;
  };
  const value = normalize(left);
  return Boolean(value && value === normalize(right));
}

function reportedContext(model: Record<string, unknown>): number | null {
  for (const field of [
    "max_model_len",
    "context_length",
    "max_context_length",
    "context_window",
  ]) {
    const value = model[field];
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0)
      return value;
  }
  return null;
}

function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const aborted = () => {
      signal.removeEventListener("abort", aborted);
      reject(new Error("aborted"));
    };
    signal.addEventListener("abort", aborted, { once: true });
    operation.then(
      (value) => {
        signal.removeEventListener("abort", aborted);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", aborted);
        reject(error);
      },
    );
    if (signal.aborted) aborted();
  });
}

// Keep response and transport details out of errors: they may contain credentials.
export function createLocalModels(initial: ModelProfile | undefined) {
  const configured = initial?.id === "local" ? initial : undefined;
  const matchingPreset =
    configured &&
    presets.find((server) => sameEndpoint(server.base, configured.base));
  const entries: LocalServer[] = [
    ...(configured
      ? [
          {
            id: "project",
            label: matchingPreset?.label ?? "Project local server",
            base: configured.base,
            key: configured.key,
            engine: configured.engine,
            thinkingOff: configured.thinkingOff,
            minimumContext: configured.minimumContext,
            ninfer: configured.engine === "ninfer" || matchingPreset?.ninfer,
          },
        ]
      : []),
    ...presets.filter((server) => server !== matchingPreset),
  ];
  const knownServers = new Map(entries.map((server) => [server.id, server]));

  function getServer(id: string) {
    const server = knownServers.get(id);
    if (!server) throw new Error("Choose an available local model server.");
    return server;
  }

  async function discover(
    serverId: string,
    signal: AbortSignal,
  ): Promise<LocalModel[]> {
    const server = getServer(serverId);
    const url = endpoint(server.base);
    if (!url)
      throw new Error("The configured local model endpoint is invalid.");
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/models`;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) controller.abort();
    const timeout = setTimeout(cancel, 8_000);
    try {
      const response = await abortable(
        fetch(url, {
          signal: controller.signal,
          redirect: "error",
          credentials: "omit",
          headers: server.key
            ? { Authorization: `Bearer ${server.key}` }
            : undefined,
        }),
        controller.signal,
      );
      if (!response.ok) throw new Error("request");
      const reader = response.body?.getReader();
      if (!reader) throw new Error("malformed");
      const decoder = new TextDecoder();
      let bytes = 0;
      let body = "";
      try {
        while (true) {
          const { done, value } = await abortable(
            reader.read(),
            controller.signal,
          );
          if (done) break;
          bytes += value.byteLength;
          if (bytes > 1_048_576) throw new Error("malformed");
          body += decoder.decode(value, { stream: true });
        }
        body += decoder.decode();
      } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      let payload: unknown;
      try {
        payload = JSON.parse(body);
      } catch {
        throw new Error("malformed");
      }
      if (
        !payload ||
        typeof payload !== "object" ||
        !("data" in payload) ||
        !Array.isArray(payload.data)
      )
        throw new Error("malformed");
      const models = new Map<string, LocalModel>();
      for (const item of payload.data) {
        if (
          !item ||
          typeof item !== "object" ||
          typeof item.id !== "string" ||
          !item.id.trim() ||
          item.id.length > 512 ||
          /[\u0000-\u001f\u007f]/.test(item.id) ||
          (configured?.key && item.id.includes(configured.key))
        )
          throw new Error("malformed");
        if (server.ninfer && item.owned_by !== "ninfer") continue;
        models.set(item.id, { id: item.id, context: reportedContext(item) });
      }
      return [...models.values()];
    } catch (error) {
      if (signal.aborted)
        throw new Error("Local model discovery was cancelled.");
      if (error instanceof Error && error.message === "malformed")
        throw new Error(
          "The local model server returned a malformed model catalog.",
        );
      throw new Error(
        "The local model server is unreachable or did not complete model discovery.",
      );
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
    }
  }

  async function select(
    serverId: string,
    model: string,
    signal: AbortSignal,
  ): Promise<ModelProfile> {
    const server = getServer(serverId);
    const models = await discover(serverId, signal);
    if (!models.some((entry) => entry.id === model))
      throw new Error(
        "Choose a model currently available on this local server.",
      );
    return {
      id: "local",
      server: server.id,
      base: server.base.replace(/\/+$/, ""),
      model,
      key: server.key,
      engine: server.engine,
      ...(server.thinkingOff !== undefined && {
        thinkingOff: server.thinkingOff,
      }),
      ...(server.minimumContext !== undefined && {
        minimumContext: server.minimumContext,
      }),
    };
  }

  return {
    servers: entries.map(({ id, label }) => ({ id, label })),
    discover,
    select,
  };
}

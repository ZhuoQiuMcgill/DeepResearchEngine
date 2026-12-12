import { afterEach, expect, it, vi } from "vitest";
import { createLocalModels } from "./localModels";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const signal = () => new AbortController().signal;
const catalog = (data: unknown[]) => Response.json({ data });

it("offers fixed loopback servers without requiring a configured model", () => {
  expect(createLocalModels(undefined).servers).toEqual([
    { id: "ninfer", label: "NInfer · 18086" },
    { id: "llama", label: "llama.cpp · 8002" },
    { id: "ollama", label: "Ollama · 11434" },
    { id: "lmstudio", label: "LM Studio · 1234" },
  ]);
  expect(
    createLocalModels({
      id: "api",
      base: "https://example.invalid",
      model: "remote",
      key: "remote-key",
    }).servers,
  ).toHaveLength(4);
});

it("deduplicates a configured loopback endpoint and preserves its model settings", async () => {
  const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    catalog([{ id: "qwen", owned_by: "ninfer", max_model_len: 300000 }]),
  );
  vi.stubGlobal("fetch", fetch);
  const local = createLocalModels({
    id: "local",
    base: "http://localhost:18086/v1/",
    model: "old",
    key: "fixture-project-key",
    engine: "ninfer",
    minimumContext: 299000,
    thinkingOff: false,
  });
  expect(local.servers.map(({ id }) => id)).toEqual([
    "project",
    "llama",
    "ollama",
    "lmstudio",
  ]);
  expect(local.servers[0].label).toBe("NInfer · 18086");
  expect(await local.select("project", "qwen", signal())).toEqual({
    id: "local",
    server: "project",
    base: "http://localhost:18086/v1",
    model: "qwen",
    key: "fixture-project-key",
    engine: "ninfer",
    minimumContext: 299000,
    thinkingOff: false,
  });
  expect(fetch).toHaveBeenCalledOnce();
  expect(String(fetch.mock.calls[0]?.[0])).toBe(
    "http://localhost:18086/v1/models",
  );
});

it("filters other engines from NInfer, preserving actual models on generic services", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      catalog([
        { id: "other", owned_by: "llama", max_model_len: 4096 },
        { id: "qwen", owned_by: "ninfer", max_model_len: 262144 },
        { id: "unknown-context" },
      ]),
    ),
  );
  const local = createLocalModels(undefined);
  expect(await local.discover("ninfer", signal())).toEqual([
    { id: "qwen", context: 262144 },
  ]);
  expect(await local.discover("ollama", signal())).toEqual([
    { id: "other", context: 4096 },
    { id: "qwen", context: 262144 },
    { id: "unknown-context", context: null },
  ]);
  await expect(local.select("ninfer", "other", signal())).rejects.toThrow(
    "currently available",
  );
});

it("rediscovers before selection and rejects models removed from the chosen service", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(catalog([{ id: "loaded" }]))
    .mockResolvedValueOnce(catalog([]));
  vi.stubGlobal("fetch", fetch);
  const local = createLocalModels(undefined);
  expect(await local.discover("llama", signal())).toEqual([
    { id: "loaded", context: null },
  ]);
  await expect(local.select("llama", "loaded", signal())).rejects.toThrow(
    "currently available",
  );
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("uses exact model IDs and project-specific preset defaults", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => catalog([{ id: "loaded", owned_by: "ninfer" }])),
  );
  const local = createLocalModels(undefined);
  await expect(local.select("llama", " loaded ", signal())).rejects.toThrow(
    "currently available",
  );
  for (const server of ["ninfer", "llama"]) {
    expect(await local.select(server, "loaded", signal())).toMatchObject({
      id: "local",
      server,
      model: "loaded",
      engine: server,
      thinkingOff: true,
      minimumContext: 262144,
    });
  }
  for (const server of ["ollama", "lmstudio"]) {
    const profile = await local.select(server, "loaded", signal());
    expect(profile.engine).toBe(server);
    expect(profile.key).toBeUndefined();
    expect(profile.minimumContext).toBeUndefined();
    expect(profile.thinkingOff).toBeUndefined();
  }
});

it("never copies project credentials to another server and rejects redirects", async () => {
  const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    catalog([]),
  );
  vi.stubGlobal("fetch", fetch);
  const local = createLocalModels({
    id: "local",
    base: "https://configured.invalid/v1",
    model: "fixture",
    key: "fixture-only-secret",
    engine: "ninfer",
  });
  await local.discover("project", signal());
  await local.discover("ollama", signal());
  expect(fetch.mock.calls[0][1]).toMatchObject({
    redirect: "error",
    credentials: "omit",
    headers: { Authorization: "Bearer fixture-only-secret" },
  });
  expect(fetch.mock.calls[1][1]?.headers).toBeUndefined();
  expect(fetch.mock.calls[1][1]?.redirect).toBe("error");
  expect(JSON.stringify(local.servers)).not.toContain("fixture-only-secret");
  expect(JSON.stringify(local.servers)).not.toContain("configured.invalid");
});

it("only requests known endpoints and rejects credential-bearing configured URLs", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const local = createLocalModels(undefined);
  for (const id of ["https://attacker.invalid/v1", "__proto__", "project"]) {
    await expect(local.discover(id, signal())).rejects.toThrow(
      "available local model server",
    );
  }
  const invalid = createLocalModels({
    id: "local",
    base: "http://user:fixture-secret@localhost:8080/v1",
    model: "fixture",
    key: undefined,
  });
  await expect(invalid.discover("project", signal())).rejects.toThrow(
    "endpoint is invalid",
  );
  expect(fetch).not.toHaveBeenCalled();
});

it("distinguishes empty, malformed, and unreachable catalogs without reflecting remote data", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(catalog([]))
    .mockResolvedValueOnce(Response.json({ error: "fixture-secret" }))
    .mockResolvedValueOnce(catalog([{ id: "" }]))
    .mockRejectedValueOnce(new Error("https://fixture-secret@server.invalid"))
    .mockResolvedValueOnce(new Response("fixture-secret", { status: 401 }));
  vi.stubGlobal("fetch", fetch);
  const local = createLocalModels(undefined);
  expect(await local.discover("ollama", signal())).toEqual([]);
  for (let index = 0; index < 2; index++)
    await expect(local.discover("ollama", signal())).rejects.toThrow(
      "malformed model catalog",
    );
  for (let index = 0; index < 2; index++)
    await expect(local.discover("ollama", signal())).rejects.toThrow(
      /^The local model server is unreachable or did not complete model discovery\.$/,
    );
});

it("reports supported context metadata and keeps missing or invalid context unknown", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      catalog([
        { id: "a", context_length: 32768 },
        { id: "b", max_context_length: 65536 },
        { id: "c", context_window: 8192 },
        { id: "d", max_model_len: -1 },
        { id: "e", max_model_len: "12345" },
      ]),
    ),
  );
  expect(
    await createLocalModels(undefined).discover("lmstudio", signal()),
  ).toEqual([
    { id: "a", context: 32768 },
    { id: "b", context: 65536 },
    { id: "c", context: 8192 },
    { id: "d", context: null },
    { id: "e", context: null },
  ]);
});

it("aborts slow requests and sanitizes abort errors", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          const cancel = () => reject(new Error("fixture-secret"));
          init?.signal?.addEventListener("abort", cancel, { once: true });
          if (init?.signal?.aborted) cancel();
        }),
    ),
  );
  const local = createLocalModels(undefined);
  const timeout = expect(local.discover("ollama", signal())).rejects.toThrow(
    "unreachable",
  );
  await vi.advanceTimersByTimeAsync(8_000);
  await timeout;
  const controller = new AbortController();
  const cancelled = expect(
    local.discover("ollama", controller.signal),
  ).rejects.toThrow("was cancelled");
  controller.abort();
  await cancelled;
});

it("limits catalog size and rejects accidental credential echoes", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(" ".repeat(1_048_577)))
    .mockResolvedValueOnce(catalog([{ id: "fixture-secret" }]));
  vi.stubGlobal("fetch", fetch);
  const local = createLocalModels({
    id: "local",
    base: "http://localhost:8080/v1",
    model: "fixture",
    key: "fixture-secret",
  });
  await expect(local.discover("project", signal())).rejects.toThrow(
    "malformed model catalog",
  );
  await expect(local.discover("project", signal())).rejects.toThrow(
    "malformed model catalog",
  );
});

it("applies the discovery deadline while a server stalls its response body", async () => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new ReadableStream({ cancel }))),
  );
  const pending = expect(
    createLocalModels(undefined).discover("ollama", signal()),
  ).rejects.toThrow("unreachable");
  await vi.advanceTimersByTimeAsync(8_000);
  await pending;
  expect(cancel).toHaveBeenCalledOnce();
});

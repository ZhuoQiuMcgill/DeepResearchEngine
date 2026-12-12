import { EventEmitter } from "node:events";
import {
  mkdtempSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import type {
  IncomingHttpHeaders,
  IncomingMessage,
  ServerResponse,
} from "node:http";
import type { Connect } from "vite";
import { afterEach, expect, it, vi } from "vitest";
import { plannerPlugin } from "./planner";

afterEach(() => vi.unstubAllGlobals());

function requestHandler(
  env: Record<string, string>,
  accountStorePath?: string,
) {
  let middleware: Connect.NextHandleFunction;
  const install = plannerPlugin(env, accountStorePath)
    .configureServer as (server: {
    middlewares: { use: (handler: Connect.NextHandleFunction) => void };
  }) => void;
  install({ middlewares: { use: (handler) => (middleware = handler) } });

  return async (
    url: string,
    body?: Record<string, unknown>,
    headers: IncomingHttpHeaders = {},
  ) => {
    const req = Object.assign(
      Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []),
      {
        url,
        method: body ? "POST" : "GET",
        headers: {
          host: "127.0.0.1:5178",
          ...(body ? { "content-type": "application/json" } : {}),
          ...headers,
        },
      },
    );
    const responseHeaders = new Headers();
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      writableEnded: false,
      destroyed: false,
      payload: "",
      setHeader(name: string, value: string) {
        responseHeaders.set(name, value);
      },
      end(payload: string) {
        this.payload = payload;
        this.writableEnded = true;
      },
    });
    await middleware(
      req as unknown as IncomingMessage,
      res as unknown as ServerResponse,
      () => {
        throw new Error("Expected planner route");
      },
    );
    return {
      status: res.statusCode,
      data: JSON.parse(res.payload),
      headers: responseHeaders,
    };
  };
}

it("routes both model profiles and keeps API flags, credentials and telemetry separate", async () => {
  const provider = vi.fn(async (target: URL | string, init?: RequestInit) => {
    const url = new URL(target);
    if (url.pathname.endsWith("/models"))
      return Response.json({
        data: [{ id: "local-qwen", owned_by: "ninfer", max_model_len: 262144 }],
      });
    return Response.json({
      choices: [
        { message: { content: JSON.stringify({ tasks: [{ id: "a" }] }) } },
      ],
    });
  });
  vi.stubGlobal("fetch", provider);
  const request = requestHandler({
    PLANNER_BASE_URL: "http://127.0.0.1:18086/v1",
    PLANNER_MODEL: "local-qwen",
    PLANNER_ENGINE: "ninfer",
    PLANNER_ENABLE_THINKING: "false",
    PLANNER_MIN_CONTEXT: "262144",
    PLANNER_REMOTE_BASE_URL: "https://provider.invalid/v1",
    PLANNER_REMOTE_MODEL: "remote-model",
    PLANNER_REMOTE_API_KEY: "fixture-secret",
  });

  const catalog = await request("/api/planner");
  expect(catalog.data).toEqual({
    configured: true,
    model: "local-qwen",
    defaultProfile: "local",
    profiles: [
      {
        id: "local",
        model: "local-qwen",
        server: "project",
        configId: expect.any(String),
      },
      { id: "api", model: "remote-model" },
    ],
    localServers: [
      { id: "project", label: expect.any(String) },
      { id: "llama", label: expect.any(String) },
      { id: "ollama", label: expect.any(String) },
      { id: "lmstudio", label: expect.any(String) },
    ],
    apiAccounts: [],
    apiProviders: [
      {
        id: "anthropic",
        label: "Anthropic",
        defaultModel: "claude-haiku-5-5",
        keyConfigured: false,
      },
      {
        id: "openai",
        label: "OpenAI",
        defaultModel: "gpt-6-luna",
        keyConfigured: false,
      },
      {
        id: "deepseek",
        label: "DeepSeek",
        defaultModel: "deepseek-flash",
        keyConfigured: false,
      },
    ],
  });

  expect(
    (
      await request("/api/plan", {
        question: "Explain EBD",
        profile: "invalid",
      })
    ).status,
  ).toBe(400);
  expect(provider).not.toHaveBeenCalled();

  const api = await request("/api/node", {
    profile: "api",
    requestId: "api-request",
    question: "Explain EBD",
    node: {
      role: "Writer",
      prompt: "Explain",
      label: "Writer",
      model: "local-model",
    },
    upstream: [],
  });
  expect(api.status).toBe(200);
  expect(api.data.performance.model).toBe("remote-model");
  expect(provider).toHaveBeenCalledTimes(1);
  const [apiUrl, apiInit] = provider.mock.calls[0];
  expect(String(apiUrl)).toBe("https://provider.invalid/v1/chat/completions");
  expect(new Headers(apiInit?.headers).get("Authorization")).toBe(
    "Bearer fixture-secret",
  );
  const apiBody = JSON.parse(apiInit?.body as string);
  expect(apiBody.model).toBe("remote-model");
  expect(apiBody).not.toHaveProperty("enable_thinking");
  expect(apiBody).not.toHaveProperty("timings_per_token");
  expect(apiBody).not.toHaveProperty("chat_template_kwargs");

  const apiTelemetry = await request("/api/telemetry?profile=api");
  expect(apiTelemetry.data).toMatchObject({
    profile: "api",
    requestId: "api-request",
    runtime: { context: null },
  });
  expect(provider).toHaveBeenCalledTimes(1);
  const local = await request("/api/plan", {
    question: "Explain EBD",
    requestId: "local-request",
  });
  expect(local.status).toBe(200);
  expect(local.data.model).toBe("local-qwen");
  const [localUrl, localInit] = provider.mock.calls[2];
  expect(String(localUrl)).toBe("http://127.0.0.1:18086/v1/chat/completions");
  expect(new Headers(localInit?.headers).get("Authorization")).toBeNull();
  expect(JSON.parse(localInit?.body as string)).toMatchObject({
    enable_thinking: false,
    model: "local-qwen",
  });
  const localTelemetry = await request("/api/telemetry?profile=local");
  expect(localTelemetry.data).toMatchObject({
    profile: "local",
    requestId: "local-request",
    runtime: { context: 262144 },
  });
  expect((await request("/api/telemetry?profile=api")).data.requestId).toBe(
    "api-request",
  );
});

it("lists fixed local servers and discovers only a selected server on loopback", async () => {
  const upstream = vi.fn(async (_target: URL | string, _init?: RequestInit) =>
    Response.json({
      data: [
        { id: "local-1", owned_by: "ninfer", max_model_len: 262144 },
        { id: "local-2", owned_by: "ninfer", max_model_len: 131072 },
      ],
    }),
  );
  vi.stubGlobal("fetch", upstream);
  const unconfigured = requestHandler({});
  const fixed = (await unconfigured("/api/planner")).data.localServers;
  expect(fixed).toEqual([
    { id: "ninfer", label: expect.any(String) },
    { id: "llama", label: expect.any(String) },
    { id: "ollama", label: expect.any(String) },
    { id: "lmstudio", label: expect.any(String) },
  ]);
  const request = requestHandler({
    PLANNER_BASE_URL: "http://127.0.0.1:18086/v1",
    PLANNER_MODEL: "local-1",
    PLANNER_ENGINE: "ninfer",
    OPENAI_API_KEY: "fixture-api-key",
  });
  for (const headers of [
    { host: "foreign.example" },
    { origin: "https://foreign.example" },
  ]) {
    expect(
      (await request("/api/local-models?server=project", undefined, headers))
        .status,
    ).toBe(403);
  }
  for (const server of [
    "unknown",
    "https://foreign.example/v1",
    "http://127.0.0.1:9999/v1",
  ]) {
    expect(
      (await request(`/api/local-models?server=${encodeURIComponent(server)}`))
        .status,
    ).toBe(400);
  }
  expect(upstream).not.toHaveBeenCalled();
  const discovered = await request("/api/local-models?server=project");
  expect(discovered.status).toBe(200);
  expect(discovered.headers.get("Cache-Control")).toBe("no-store");
  expect(discovered.data).toEqual({
    server: "project",
    models: [
      { id: "local-1", context: 262144 },
      { id: "local-2", context: 131072 },
    ],
  });
  expect(upstream).toHaveBeenCalledOnce();
  const [url, init] = upstream.mock.calls[0];
  expect(String(url)).toBe("http://127.0.0.1:18086/v1/models");
  expect(init?.method ?? "GET").toBe("GET");
  expect(new Headers(init?.headers).get("Authorization")).toBeNull();
});

it("selects only exactly listed local models and rejects foreign configuration without changing either profile", async () => {
  const upstream = vi.fn(async (_target: URL | string, _init?: RequestInit) =>
    Response.json({
      data: [{ id: "local-2", owned_by: "ninfer", max_model_len: 262144 }],
    }),
  );
  vi.stubGlobal("fetch", upstream);
  const request = requestHandler({
    PLANNER_BASE_URL: "http://127.0.0.1:18086/v1",
    PLANNER_MODEL: "local-1",
    PLANNER_ENGINE: "ninfer",
    OPENAI_API_KEY: "fixture-api-key",
  });
  const initial = (await request("/api/planner")).data;
  const selection = {
    action: "select-local",
    server: "project",
    model: "local-2",
  };
  for (const headers of [
    { host: "foreign.example" },
    { origin: "https://foreign.example" },
  ]) {
    expect((await request("/api/planner", selection, headers)).status).toBe(
      403,
    );
  }
  for (const server of [
    "unknown",
    "https://foreign.example/v1",
    "http://127.0.0.1:9999/v1",
  ]) {
    expect(
      (await request("/api/planner", { ...selection, server })).status,
    ).toBe(400);
  }
  expect(upstream).not.toHaveBeenCalled();
  for (const model of ["local-unknown", "local-2-extra", "LOCAL-2"]) {
    expect(
      (await request("/api/planner", { ...selection, model })).status,
    ).toBe(400);
  }
  expect(upstream).toHaveBeenCalledTimes(3);
  expect((await request("/api/planner")).data).toEqual(initial);
  for (const [url, init] of upstream.mock.calls) {
    expect(String(url)).toBe("http://127.0.0.1:18086/v1/models");
    expect(new Headers(init?.headers).get("Authorization")).toBeNull();
  }
});

it("routes every local operation to the selected model, rejects stale configurations and retains API settings", async () => {
  const upstream = vi.fn(async (target: URL | string, init?: RequestInit) => {
    const url = new URL(target);
    if (url.pathname.endsWith("/models")) {
      return Response.json({
        data: [
          { id: "local-1", owned_by: "ninfer", max_model_len: 262144 },
          { id: "local-2", owned_by: "ninfer", max_model_len: 262144 },
        ],
      });
    }
    if (url.hostname === "api.openai.com") {
      return Response.json({
        status: "completed",
        output: [
          {
            type: "message",
            content: [{ type: "output_text", text: '{"tasks":[]}' }],
          },
        ],
      });
    }
    expect(new Headers(init?.headers).get("Authorization")).toBeNull();
    expect(JSON.parse(String(init?.body)).model).toBe("local-2");
    return Response.json({
      choices: [{ message: { content: '{"tasks":[]}' } }],
    });
  });
  vi.stubGlobal("fetch", upstream);
  const request = requestHandler({
    PLANNER_BASE_URL: "http://127.0.0.1:18086/v1",
    PLANNER_MODEL: "local-1",
    PLANNER_ENGINE: "ninfer",
    PLANNER_MIN_CONTEXT: "262144",
    OPENAI_API_KEY: "fixture-api-key",
  });
  const initial = (await request("/api/planner")).data;
  const oldLocal = initial.profiles.find(
    (profile: { id: string }) => profile.id === "local",
  );
  const oldApi = initial.profiles.find(
    (profile: { id: string }) => profile.id === "api",
  );
  const selected = await request("/api/planner", {
    action: "select-local",
    server: "project",
    model: "local-2",
  });
  expect(selected.status).toBe(200);
  expect(upstream).toHaveBeenCalledOnce();
  expect(String(upstream.mock.calls[0][0])).toBe(
    "http://127.0.0.1:18086/v1/models",
  );
  const local = selected.data.profiles.find(
    (profile: { id: string }) => profile.id === "local",
  );
  expect(local).toEqual({
    id: "local",
    model: "local-2",
    server: "project",
    configId: expect.any(String),
  });
  expect(local.configId).not.toBe(oldLocal.configId);
  expect(selected.data.model).toBe("local-2");
  expect(
    selected.data.profiles.find(
      (profile: { id: string }) => profile.id === "api",
    ),
  ).toEqual(oldApi);
  expect(selected.data.apiConfig).toEqual(initial.apiConfig);
  expect(selected.data.apiAccounts).toEqual(initial.apiAccounts);
  expect(JSON.stringify(selected.data)).not.toContain("fixture-api-key");
  expect((await request("/api/planner")).data).toEqual(selected.data);

  const node = {
    role: "Writer",
    prompt: "Explain",
    label: "Writer",
    model: "local-2",
  };
  const operations: [string, Record<string, unknown>][] = [
    ["/api/plan", {}],
    ["/api/node", { node, upstream: [] }],
    ["/api/follow-ups", { notes: "Completed research notes." }],
  ];
  const callsAfterSelection = upstream.mock.calls.length;
  for (const [path, payload] of operations) {
    expect(
      (
        await request(path, {
          ...payload,
          profile: "local",
          question: "What is EBD?",
          configId: oldLocal.configId,
        })
      ).status,
    ).toBe(409);
  }
  expect(upstream).toHaveBeenCalledTimes(callsAfterSelection);
  for (const [path, payload] of operations) {
    const result = await request(path, {
      ...payload,
      profile: "local",
      question: "What is EBD?",
      configId: local.configId,
      requestId: path,
    });
    expect(result.status).toBe(200);
    expect(result.data.model).toBe("local-2");
    expect(result.data.performance.model).toBe("local-2");
  }
  const telemetry = await request("/api/telemetry?profile=local");
  expect(telemetry.data).toMatchObject({
    profile: "local",
    model: "local-2",
    requestId: "/api/follow-ups",
    runtime: { context: 262144 },
  });
  const completions = upstream.mock.calls.filter(([url]) =>
    new URL(url).pathname.endsWith("/chat/completions"),
  );
  expect(completions).toHaveLength(3);
  for (const [url, init] of upstream.mock.calls) {
    expect(String(url)).toMatch(/^http:\/\/127\.0\.0\.1:18086\/v1\//);
    expect(new Headers(init?.headers).get("Authorization")).toBeNull();
  }
  const api = await request("/api/plan", {
    profile: "api",
    question: "What is EBD?",
    configId: oldApi.configId,
  });
  expect(api.status).toBe(200);
  expect(api.data.model).toBe(oldApi.model);
  const [apiUrl, apiInit] = upstream.mock.calls.at(-1)!;
  expect(String(apiUrl)).toBe("https://api.openai.com/v1/responses");
  expect(new Headers(apiInit?.headers).get("Authorization")).toBe(
    "Bearer fixture-api-key",
  );
});

function tempAccountStore() {
  return join(
    mkdtempSync(join(tmpdir(), "canvas-accounts-test-")),
    "accounts.json",
  );
}

it("persists separate named accounts and reuses only the selected account's key", async () => {
  const path = tempAccountStore();
  const env = { OPENAI_API_KEY: "fixture-environment-secret" };
  const send = vi.fn(async (_target: URL | string, _init?: RequestInit) =>
    Response.json({
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: '{"tasks":[]}' }],
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", send);
  try {
    const request = requestHandler(env, path);
    const envAccount = {
      id: "env:openai",
      label: "Configured key (.env)",
      provider: "openai",
      model: "gpt-6-luna",
      isEnv: true,
    };
    expect((await request("/api/planner")).data.apiAccounts).toEqual([
      envAccount,
    ]);
    const setup = {
      action: "save",
      provider: "openai",
      model: "fixture-openai-model",
    };
    expect(
      (await request("/api/planner", { ...setup, label: "Student A" })).status,
    ).toBe(400);
    const savedA = await request("/api/planner", {
      ...setup,
      label: "Student A",
      apiKey: "fixture-student-a-key",
    });
    expect(savedA.status).toBe(200);
    const a = savedA.data.apiAccounts[1];
    const savedB = await request("/api/planner", {
      ...setup,
      label: "Student B",
      apiKey: "fixture-student-b-key",
    });
    expect(savedB.status).toBe(200);
    const b = savedB.data.apiAccounts[2];
    expect(b.id).not.toBe(a.id);
    expect(savedB.data.apiConfig).toMatchObject({ accountId: b.id });
    expect(
      (
        await request("/api/planner", {
          ...setup,
          id: envAccount.id,
          label: "Renamed env",
          apiKey: "fixture-invalid-key",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request("/api/planner", {
          ...setup,
          id: b.id,
          provider: "anthropic",
          label: "Moved",
        })
      ).status,
    ).toBe(400);
    const afterRestart = requestHandler(env, path);
    const catalog = (await afterRestart("/api/planner")).data;
    expect(catalog.apiAccounts).toEqual([envAccount, a, b]);
    expect(catalog.apiConfig.accountId).toBe(b.id);
    expect(JSON.stringify(catalog)).not.toContain("fixture-student-a-key");
    expect(JSON.stringify(catalog)).not.toContain("fixture-student-b-key");
    expect(JSON.stringify(catalog)).not.toContain("fixture-environment-secret");

    const chooseA = await afterRestart("/api/planner", {
      action: "select",
      accountId: a.id,
    });
    expect(chooseA.status).toBe(200);
    const idA = chooseA.data.profiles[0].configId;
    const renameA = await afterRestart("/api/planner", {
      ...setup,
      id: a.id,
      label: "Student A updated",
    });
    expect(renameA.status).toBe(200);
    expect(renameA.data.apiAccounts[1].label).toBe("Student A updated");
    expect(renameA.data.profiles[0].configId).toBe(idA);
    expect(
      (
        await afterRestart("/api/plan", {
          profile: "api",
          question: "What is EBD?",
          configId: idA,
        })
      ).status,
    ).toBe(200);
    expect(
      new Headers(send.mock.calls[0][1]?.headers).get("Authorization"),
    ).toBe("Bearer fixture-student-a-key");

    const chooseEnv = await afterRestart("/api/planner", {
      action: "select",
      accountId: envAccount.id,
    });
    expect(chooseEnv.data.apiConfig.accountId).toBe(envAccount.id);
    expect(
      (
        await afterRestart("/api/plan", {
          profile: "api",
          question: "What is EBD?",
          configId: idA,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await afterRestart("/api/plan", {
          profile: "api",
          question: "What is EBD?",
          configId: chooseEnv.data.profiles[0].configId,
        })
      ).status,
    ).toBe(200);
    expect(
      new Headers(send.mock.calls[1][1]?.headers).get("Authorization"),
    ).toBe("Bearer fixture-environment-secret");
    expect(readFileSync(path, "utf8")).not.toContain(
      "fixture-environment-secret",
    );
  } finally {
    try {
      rmSync(path, { force: true });
    } finally {
      rmdirSync(dirname(path));
    }
  }
});

it("leaves an unreadable account store intact and keeps environment profiles available", async () => {
  const path = tempAccountStore();
  writeFileSync(path, "incomplete JSON", "utf8");
  try {
    const request = requestHandler(
      { ANTHROPIC_API_KEY: "fixture-env-key" },
      path,
    );
    expect((await request("/api/planner")).data.apiAccounts).toMatchObject([
      { id: "env:anthropic" },
    ]);
    const failed = await request("/api/planner", {
      action: "save",
      provider: "openai",
      label: "Student A",
      model: "fixture-model",
      apiKey: "fixture-new-key",
    });
    expect(failed).toMatchObject({
      status: 400,
      data: { error: "The local API account file could not be read." },
    });
    expect(readFileSync(path, "utf8")).toBe("incomplete JSON");
  } finally {
    rmSync(path, { force: true });
    rmdirSync(dirname(path));
  }
});

it("retains an API-only setup and rejects unavailable local selection", async () => {
  const provider = vi.fn(async () =>
    Response.json({ choices: [{ message: { content: '{"tasks":[]}' } }] }),
  );
  vi.stubGlobal("fetch", provider);
  const request = requestHandler({
    PLANNER_BASE_URL: "https://provider.invalid/v1",
    PLANNER_MODEL: "legacy-api-model",
  });
  const catalog = (await request("/api/planner")).data;
  expect(catalog.defaultProfile).toBe("api");
  expect(
    catalog.localServers.map((server: { id: string }) => server.id),
  ).toEqual(["ninfer", "llama", "ollama", "lmstudio"]);
  expect(
    (await request("/api/plan", { question: "Explain EBD", profile: "local" }))
      .status,
  ).toBe(503);
  expect(provider).not.toHaveBeenCalled();
  expect(
    (await request("/api/plan", { question: "Explain EBD" })).data.model,
  ).toBe("legacy-api-model");
  expect(provider).toHaveBeenCalledTimes(1);
});

it("saves a named API key on loopback and rejects stale or foreign settings", async () => {
  const upstream = vi.fn(async (_target: URL | string, _init?: RequestInit) =>
    Response.json({
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: '{"tasks":[]}' }],
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", upstream);
  const key = "fixture-openai-key";
  const request = requestHandler({
    ANTHROPIC_API_KEY: "fixture-anthropic-key",
  });
  const settings = {
    provider: "openai",
    model: "fixture-openai-model",
    apiKey: key,
  };
  expect(
    (
      await request("/api/planner", settings, {
        origin: "https://other.example",
      })
    ).status,
  ).toBe(403);
  expect(
    (await request("/api/planner", settings, { host: "other.example" })).status,
  ).toBe(403);
  expect(
    (await request("/api/planner", settings, { "content-type": "text/plain" }))
      .status,
  ).toBe(415);
  expect(
    (await request("/api/planner", { ...settings, provider: "other" })).status,
  ).toBe(400);
  expect(upstream).not.toHaveBeenCalled();

  const configured = await request("/api/planner", settings);
  expect(configured.status).toBe(200);
  expect(configured.headers.get("Cache-Control")).toBe("no-store");
  expect(configured.data.apiConfig).toEqual({
    provider: "openai",
    model: "fixture-openai-model",
  });
  const apiProfile = configured.data.profiles.find(
    (profile: { id: string }) => profile.id === "api",
  );
  expect(apiProfile).toMatchObject({
    id: "api",
    provider: "openai",
    configId: expect.any(String),
  });
  expect(JSON.stringify(configured.data)).not.toContain(key);
  const catalog = await request("/api/planner");
  expect(catalog.data).toEqual(configured.data);
  expect(JSON.stringify(catalog.data)).not.toContain("fixture-anthropic-key");

  const planning = await request("/api/plan", {
    profile: "api",
    question: "Explain EBD",
    configId: apiProfile.configId,
  });
  expect(planning.status).toBe(200);
  expect(planning.data.model).toBe("fixture-openai-model");
  const [url, init] = upstream.mock.calls[0];
  expect(String(url)).toBe("https://api.openai.com/v1/responses");
  expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${key}`);
  expect(JSON.parse(String(init?.body)).input).toBe("Explain EBD");

  const reused = await request("/api/planner", {
    provider: "anthropic",
    model: "fixture-claude-model",
  });
  expect(reused.status).toBe(200);
  expect(reused.data.profiles[0].configId).not.toBe(apiProfile.configId);
  const stale = await request("/api/plan", {
    profile: "api",
    question: "Explain EBD",
    configId: apiProfile.configId,
  });
  expect(stale.status).toBe(409);
  expect(upstream).toHaveBeenCalledOnce();
});

it("routes named API Searchers and Local Qwen API-assisted search through the same Canvas results", async () => {
  const sourceUrl = "https://primary.example/research";
  const upstream = vi.fn(async (target: URL | string, init?: RequestInit) => {
    const url = new URL(target);
    if (url.host === "api.openai.com") {
      expect(new Headers(init?.headers).get("Authorization")).toBe(
        "Bearer fixture-search-key",
      );
      expect(JSON.parse(String(init?.body)).tools).toEqual([
        { type: "web_search" },
      ]);
      return Response.json({
        status: "completed",
        usage: { input_tokens: 101, output_tokens: 25 },
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: "Grounded provider notes.",
                annotations: [
                  {
                    type: "url_citation",
                    title: "Primary source",
                    url: sourceUrl,
                    end_index: 24,
                  },
                ],
              },
            ],
          },
        ],
      });
    }
    expect(url.hostname).toBe("127.0.0.1");
    expect(new Headers(init?.headers).get("Authorization")).toBeNull();
    if (url.pathname.endsWith("/models"))
      return Response.json({
        data: [{ id: "local-qwen", owned_by: "ninfer", max_model_len: 262144 }],
      });
    const localInput = JSON.parse(
      JSON.parse(String(init?.body)).messages[1].content,
    );
    expect(localInput.question).toBe(
      "Explain EBD from its project documentation.",
    );
    expect(localInput.sourceScope).toBe("OpenAI web search");
    expect(localInput.providerSearchNotes).toContain(
      "Grounded provider notes.",
    );
    expect(localInput.searchResults[0].url).toBe(sourceUrl);
    return Response.json({
      usage: { prompt_tokens: 57, completion_tokens: 11 },
      choices: [{ message: { content: "Local synthesis from the source." } }],
    });
  });
  vi.stubGlobal("fetch", upstream);
  const request = requestHandler({
    OPENAI_API_KEY: "fixture-search-key",
    PLANNER_BASE_URL: "http://127.0.0.1:18086/v1",
    PLANNER_MODEL: "local-qwen",
    PLANNER_ENGINE: "ninfer",
    PLANNER_MIN_CONTEXT: "262144",
  });
  const catalog = await request("/api/planner");
  const { configId } = catalog.data.profiles.find(
    (profile: { id: string }) => profile.id === "api",
  );
  const task = {
    question: "Explain EBD from its project documentation.",
    node: {
      role: "Searcher",
      prompt: "Find a primary source.",
      label: "Find sources",
      budget: 2,
    },
    upstream: [],
  };
  const stale = await request("/api/node", {
    ...task,
    profile: "local",
    searchConfigId: "stale",
  });
  expect(stale.status).toBe(409);
  expect(upstream).not.toHaveBeenCalled();
  const api = await request("/api/node", {
    ...task,
    profile: "api",
    configId,
    requestId: "api-search",
  });
  expect(api.status).toBe(200);
  expect(api.data.output).toContain(
    `### OpenAI web search\n- [Primary source](${sourceUrl})`,
  );
  expect(api.data.performance).toMatchObject({
    model: "gpt-6-luna",
    runtime: { engine: "OpenAI" },
    metrics: { phase: "complete", inputTokens: 101, outputTokens: 25 },
  });
  const local = await request("/api/node", {
    ...task,
    profile: "local",
    searchConfigId: configId,
    requestId: "local-search",
  });
  expect(local.status).toBe(200);
  expect(local.data.output).toContain(
    `### OpenAI web search\n- [Primary source](${sourceUrl})`,
  );
  expect(local.data.output).toContain("Local synthesis from the source.");
  expect(local.data.performance).toMatchObject({
    model: "local-qwen",
    runtime: { engine: "NInfer", context: 262144 },
    metrics: { phase: "complete", inputTokens: 57, outputTokens: 11 },
  });
  expect((await request("/api/telemetry?profile=api")).data.requestId).toBe(
    "api-search",
  );
  expect((await request("/api/telemetry?profile=local")).data.requestId).toBe(
    "local-search",
  );
  expect(upstream.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/v1/responses",
    "/v1/responses",
    "/v1/models",
    "/v1/chat/completions",
  ]);
});

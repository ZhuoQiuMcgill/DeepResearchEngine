import { afterEach, expect, it, vi } from "vitest";
import { requestProviderModel } from "./providerRequests";
import { freshMetrics } from "./telemetry";

afterEach(() => vi.unstubAllGlobals());

function request(
  overrides: Partial<Parameters<typeof requestProviderModel>[0]> = {},
) {
  return {
    provider: "openai" as const,
    base: "https://api.openai.com/v1",
    model: "fixture-model",
    key: "fixture-provider-key",
    system: "Follow the workflow instructions.",
    prompt: "An exact research request?",
    maxOutputTokens: 6000,
    search: true,
    searchBudget: 3,
    signal: new AbortController().signal,
    metrics: { ...freshMetrics(), started: Date.now(), phase: "prefill" },
    ...overrides,
  };
}

function stream(...events: Record<string, unknown>[]) {
  const text = events
    .map(
      (event) =>
        `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`,
    )
    .join("");
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let index = 0; index < bytes.length; index += 19)
          controller.enqueue(bytes.slice(index, index + 19));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

it("runs OpenAI hosted search and uses provider citations and usage in the Canvas result", async () => {
  const input = request();
  const answer =
    "Found it. The domain https://unverified.example appeared in text.";
  const citation = {
    type: "url_citation",
    end_index: 9,
    title: "Primary",
    url: "https://source.example/page",
  };
  const provider = vi.fn(async (_url: string, _init: RequestInit) =>
    stream(
      { type: "response.output_text.delta", delta: answer.slice(0, 9) },
      { type: "response.output_text.delta", delta: answer.slice(9) },
      {
        type: "response.completed",
        response: {
          status: "completed",
          output: [
            {
              type: "web_search_call",
              action: {
                sources: [{ url: citation.url }, { url: "javascript:bad" }],
              },
            },
            {
              type: "message",
              content: [
                { type: "output_text", text: answer, annotations: [citation] },
              ],
            },
          ],
          usage: { input_tokens: 109, output_tokens: 20 },
        },
      },
    ),
  );
  vi.stubGlobal("fetch", provider);
  const result = await requestProviderModel(input);
  expect(provider).toHaveBeenCalledOnce();
  const [url, options] = provider.mock.calls[0];
  expect(url).toBe("https://api.openai.com/v1/responses");
  expect(options).toMatchObject({ redirect: "error", signal: input.signal });
  expect(new Headers(options.headers).get("Authorization")).toBe(
    `Bearer ${input.key}`,
  );
  expect(JSON.parse(String(options.body))).toMatchObject({
    instructions: expect.stringContaining(
      input.system + "\nUse the web search tool",
    ),
    input: input.prompt,
    tools: [{ type: "web_search" }],
    max_tool_calls: 3,
    store: false,
    stream: true,
  });
  expect(result.content).toContain(`Found it. [Primary](${citation.url})`);
  expect(result.sources).toEqual([{ title: "Primary", url: citation.url }]);
  expect(input.metrics).toMatchObject({
    phase: "generating",
    firstTokenMs: expect.any(Number),
    characters: answer.length,
    inputTokens: 109,
    outputTokens: 20,
  });
});

it("runs Anthropic hosted search and counts final cumulative usage without narration", async () => {
  const citation = {
    type: "web_search_result_location",
    title: "Manual",
    url: "https://manual.example/",
  };
  const provider = vi.fn(async (_url: string, _init: RequestInit) =>
    stream(
      {
        type: "message_start",
        message: { usage: { input_tokens: 21, output_tokens: 1 } },
      },
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "I will search." },
      },
      {
        type: "content_block_start",
        index: 1,
        content_block: { type: "web_search_tool_result", content: [citation] },
      },
      {
        type: "content_block_start",
        index: 2,
        content_block: { type: "text", text: "" },
      },
      {
        type: "content_block_delta",
        index: 2,
        delta: { type: "text_delta", text: "Answer from the manual." },
      },
      {
        type: "content_block_delta",
        index: 2,
        delta: { type: "citations_delta", citation },
      },
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: {
          input_tokens: 31,
          cache_read_input_tokens: 9,
          output_tokens: 7,
        },
      },
      { type: "message_stop" },
    ),
  );
  vi.stubGlobal("fetch", provider);
  const input = request({
    provider: "anthropic",
    base: "https://api.anthropic.com/v1",
  });
  const result = await requestProviderModel(input);
  const [url, options] = provider.mock.calls[0];
  expect(url).toBe("https://api.anthropic.com/v1/messages");
  expect(new Headers(options.headers).get("x-api-key")).toBe(input.key);
  expect(new Headers(options.headers).get("anthropic-version")).toBe(
    "2023-06-01",
  );
  expect(JSON.parse(String(options.body))).toMatchObject({
    max_tokens: 6000,
    messages: [{ role: "user", content: input.prompt }],
    tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }],
  });
  expect(result).toMatchObject({
    status: 200,
    content: "Answer from the manual.",
    sources: [{ title: "Manual", url: citation.url }],
  });
  expect(input.metrics).toMatchObject({ inputTokens: 40, outputTokens: 7 });
});

it("uses DeepSeek's Responses route for text and bounded Messages web search for Searchers", async () => {
  const provider = vi.fn(async (url: string, _init: RequestInit) =>
    url.endsWith("/messages")
      ? Response.json({
          content: [
            {
              type: "web_search_tool_result",
              content: [{ title: "Guide", url: "https://guide.example/" }],
            },
            { type: "text", text: "Here is the guide." },
          ],
          stop_reason: "end_turn",
        })
      : stream(
          { type: "response.output_text.delta", delta: "{}" },
          {
            type: "response.completed",
            response: {
              status: "completed",
              output: [
                {
                  type: "message",
                  content: [{ type: "output_text", text: "{}" }],
                },
              ],
            },
          },
        ),
  );
  vi.stubGlobal("fetch", provider);
  const input = request({
    provider: "deepseek",
    base: "https://api.deepseek.com",
    search: false,
  });
  expect(await requestProviderModel(input)).toEqual({
    status: 200,
    content: "{}",
  });
  expect(provider.mock.calls[0][0]).toBe("https://api.deepseek.com/responses");
  expect(JSON.parse(String(provider.mock.calls[0][1].body))).not.toHaveProperty(
    "tools",
  );
  expect(
    (await requestProviderModel({ ...input, search: true })).sources?.[0].title,
  ).toBe("Guide");
  expect(provider.mock.calls[1][0]).toBe(
    "https://api.deepseek.com/anthropic/v1/messages",
  );
  expect(JSON.parse(String(provider.mock.calls[1][1].body))).toMatchObject({
    thinking: { type: "disabled" },
    tools: [{ type: "web_search_20250305", max_uses: 3 }],
  });
});

it("keeps provider errors private and refuses to publish incomplete output", async () => {
  const provider = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ error: "fixture-provider-key" }, { status: 401 }),
    )
    .mockResolvedValueOnce(
      stream({ type: "response.output_text.delta", delta: "partial" }),
    );
  vi.stubGlobal("fetch", provider);
  expect(await requestProviderModel(request())).toEqual({ status: 401 });
  expect(await requestProviderModel(request())).toEqual({
    status: 502,
    error: "Could not read a complete response from the provider.",
  });
  const controller = new AbortController();
  controller.abort();
  await expect(
    requestProviderModel(request({ signal: controller.signal })),
  ).rejects.toHaveProperty("name", "AbortError");
  expect(provider).toHaveBeenCalledTimes(2);
});

it("salvages only recorded source metadata after Anthropic SSE max_tokens", async () => {
  const provider = vi.fn(async () =>
    stream(
      {
        type: "content_block_start",
        index: 0,
        content_block: {
          type: "web_search_tool_result",
          content: [
            {
              title: "Manual fixture-provider-key",
              url: "https://manual.example/",
              snippet: "Recorded fixture-provider-key snippet",
            },
            {
              title: "Secret",
              url: "https://manual.example/fixture-provider-key",
            },
            {
              title: "Credentials",
              url: "https://user:password@manual.example/",
            },
            { title: "Unsafe", url: "javascript:bad" },
          ],
        },
      },
      {
        type: "content_block_start",
        index: 1,
        content_block: { type: "text", text: "PARTIAL GENERATED REPORT" },
      },
      {
        type: "message_delta",
        delta: { stop_reason: "max_tokens" },
        usage: { output_tokens: 6000 },
      },
      { type: "message_stop" },
    ),
  );
  vi.stubGlobal("fetch", provider);
  const input = request({ provider: "anthropic" });
  const result = await requestProviderModel(input);
  expect(result).toMatchObject({
    status: 200,
    truncated: true,
    sources: [
      {
        title: "Manual [redacted]",
        url: "https://manual.example/",
        snippet: "Recorded [redacted] snippet",
      },
    ],
  });
  expect(result.content).toContain("Output limit");
  expect(result.content).toContain("source metadata only");
  expect(result.content).not.toContain("PARTIAL GENERATED");
  expect(JSON.stringify(result)).not.toContain(input.key);
  expect(input.metrics.outputTokens).toBe(6000);
  expect(provider).toHaveBeenCalledOnce();
});

it.each([true, false])(
  "rejects output limits without usable sources or for writers (search=%s)",
  async (search) => {
    const provider = vi.fn(async () =>
      Response.json({
        stop_reason: "max_tokens",
        content: [
          { type: "text", text: "partial https://invented.example/" },
          {
            type: "web_search_tool_result",
            content: search
              ? [{ url: "https://bare.example/" }]
              : [{ title: "Manual", url: "https://manual.example/" }],
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", provider);
    const result = await requestProviderModel(
      request({ provider: "anthropic", search }),
    );
    expect(result.status).toBe(502);
    expect(result.error).toContain("fixture-model");
    expect(result.error).toContain("6000 tokens");
    expect(result).not.toHaveProperty("content");
    expect(result).not.toHaveProperty("truncated");
    expect(provider).toHaveBeenCalledOnce();
  },
);

it.each(["sse", "json"])(
  "salvages OpenAI explicit max_output_tokens (%s)",
  async (format) => {
    const response = {
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      output: [
        {
          type: "web_search_call",
          action: {
            sources: [{ title: "Primary", url: "https://primary.example/" }],
          },
        },
        {
          type: "message",
          content: [{ type: "output_text", text: "partial generated answer" }],
        },
      ],
      usage: { output_tokens: 6000 },
    };
    const provider = vi.fn(async () =>
      format === "sse"
        ? stream({ type: "response.incomplete", response })
        : Response.json(response),
    );
    vi.stubGlobal("fetch", provider);
    const result = await requestProviderModel(request());
    expect(result).toMatchObject({
      status: 200,
      truncated: true,
      sources: [{ title: "Primary", url: "https://primary.example/" }],
    });
    expect(result.content).not.toContain("partial generated answer");
    expect(provider).toHaveBeenCalledOnce();
  },
);

it.each(["content_filter", "unknown"])(
  "refuses other OpenAI incomplete reasons (%s)",
  async (reason) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          status: "incomplete",
          incomplete_details: { reason },
          output: [
            {
              type: "web_search_call",
              action: {
                sources: [
                  { title: "Primary", url: "https://primary.example/" },
                ],
              },
            },
          ],
        }),
      ),
    );
    expect((await requestProviderModel(request())).status).toBe(502);
  },
);

it("refuses tool errors even when a truncated response has sources", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        stop_reason: "max_tokens",
        content: [
          {
            type: "web_search_tool_result",
            content: [
              { title: "Manual", url: "https://manual.example/" },
              { type: "web_search_tool_result_error", error_code: "limit" },
            ],
          },
        ],
      }),
    ),
  );
  const result = await requestProviderModel(request({ provider: "anthropic" }));
  expect(result.status).toBe(502);
  expect(result).not.toHaveProperty("sources");
});

it("rejects an Anthropic tool error object following an earlier successful result", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        stop_reason: "max_tokens",
        content: [
          {
            type: "web_search_tool_result",
            content: [{ title: "Original", url: "https://manual.example/" }],
          },
          {
            type: "web_search_tool_result",
            content: {
              type: "web_search_tool_result_error",
              error_code: "limit",
            },
          },
        ],
      }),
    ),
  );
  const result = await requestProviderModel(request({ provider: "anthropic" }));
  expect(result.status).toBe(502);
  expect(result).not.toHaveProperty("sources");
});

it.each([
  ["anthropic", "request-id", "req_anthropic_call_001"],
  ["openai", "x-request-id", "req_openai_call_002"],
  ["deepseek", "x-request-id", "0c4a84ea-017c-4bdd-9515-e55c4d726452"],
] as const)(
  "records only the %s response's provider request header",
  async (provider, header, id) => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response("", { status: 429, headers: { [header]: id } }),
      );
    vi.stubGlobal("fetch", fetch);
    const input = request({ provider });
    expect((await requestProviderModel(input)).status).toBe(429);
    expect(input.metrics.providerRequestId).toBe(id);
    expect(fetch).toHaveBeenCalledOnce();
    expect(new Headers(fetch.mock.calls[0][1].headers).has("request-id")).toBe(
      false,
    );
    expect(
      new Headers(fetch.mock.calls[0][1].headers).has("x-request-id"),
    ).toBe(false);
  },
);

it("keeps request IDs attached to their calls when responses complete out of order", async () => {
  let first!: (response: Response) => void;
  let second!: (response: Response) => void;
  const fetch = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          first = resolve;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          second = resolve;
        }),
    );
  vi.stubGlobal("fetch", fetch);
  const a = request(),
    b = request();
  const pendingA = requestProviderModel(a),
    pendingB = requestProviderModel(b);
  second(
    new Response("", {
      status: 429,
      headers: { "x-request-id": "req_second_call_002" },
    }),
  );
  await pendingB;
  expect(a.metrics.providerRequestId).toBeUndefined();
  expect(b.metrics.providerRequestId).toBe("req_second_call_002");
  first(
    new Response("", {
      status: 429,
      headers: { "x-request-id": "req_first_call_001" },
    }),
  );
  await pendingA;
  expect(a.metrics.providerRequestId).toBe("req_first_call_001");
  expect(b.metrics.providerRequestId).toBe("req_second_call_002");
});

it.each([
  "short",
  "req has spaces",
  "https://example.org/request",
  "req_a,b",
  "x".repeat(129),
  "sk-ant-secret-value",
  "Bearer_credentials",
  "req_api_key_value",
  "req_token_value",
  "req_fixture-provider-key",
])("rejects malformed or credential-like request IDs: %s", async (id) => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response("", { status: 429, headers: { "x-request-id": id } }),
      ),
  );
  const input = request();
  await requestProviderModel(input);
  expect(input.metrics.providerRequestId).toBeUndefined();
});

it("prefers the provider's standard header and falls back only to another valid response header", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response("", {
        status: 429,
        headers: {
          "request-id": "req_anthropic_direct_001",
          "x-request-id": "req_other_header_002",
        },
      }),
    )
    .mockResolvedValueOnce(
      new Response("", {
        status: 429,
        headers: {
          "request-id": "req_fixture-provider-key",
          "x-request-id": "req_safe_fallback_003",
        },
      }),
    );
  vi.stubGlobal("fetch", fetch);
  const input = request({ provider: "anthropic" });
  await requestProviderModel(input);
  expect(input.metrics.providerRequestId).toBe("req_anthropic_direct_001");
  await requestProviderModel(input);
  expect(input.metrics.providerRequestId).toBe("req_safe_fallback_003");
});

it("does not use response-body IDs and clears stale IDs before every call, including network failure", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        status: "completed",
        request_id: "req_body_is_not_header",
        output: [
          {
            type: "message",
            content: [{ type: "output_text", text: "Answer" }],
          },
        ],
      }),
    )
    .mockRejectedValueOnce(new TypeError("offline"));
  vi.stubGlobal("fetch", fetch);
  const input = request({ search: false });
  input.metrics.providerRequestId = "req_previous_call_001";
  expect((await requestProviderModel(input)).status).toBe(200);
  expect(input.metrics.providerRequestId).toBeUndefined();
  input.metrics.providerRequestId = "req_previous_call_002";
  await requestProviderModel(input);
  expect(input.metrics.providerRequestId).toBeUndefined();
});

it("retains a safe response header alongside successful provider usage without copying body secrets", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json(
        {
          status: "completed",
          secret: "fixture-provider-key",
          request_id: "req_body_not_recorded_002",
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: "Answer" }],
            },
          ],
          usage: { input_tokens: 12, output_tokens: 3 },
        },
        { headers: { "x-request-id": "req_success_header_001" } },
      ),
    ),
  );
  const input = request({ search: false });
  expect((await requestProviderModel(input)).status).toBe(200);
  expect(input.metrics).toMatchObject({
    providerRequestId: "req_success_header_001",
    inputTokens: 12,
    outputTokens: 3,
  });
  expect(JSON.stringify(input.metrics)).not.toContain(input.key);
  expect(JSON.stringify(input.metrics)).not.toContain(
    "req_body_not_recorded_002",
  );
});

it.each(["req_tab\tvalue", "REQ_FIXTURE-PROVIDER-KEY"])(
  "rejects control whitespace and case-changed credential echoes: %s",
  async (id) => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("", { status: 429, headers: { "x-request-id": id } }),
        ),
    );
    const input = request();
    await requestProviderModel(input);
    expect(input.metrics.providerRequestId).toBeUndefined();
  },
);

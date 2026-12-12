import type { Metrics } from "./telemetry";

export type ApiProvider = "openai" | "anthropic" | "deepseek";

type ProviderInput = {
  provider: ApiProvider;
  base: string;
  model: string;
  key: string;
  system: string;
  prompt: string;
  maxOutputTokens: number;
  search: boolean;
  searchBudget?: number;
  signal: AbortSignal;
  metrics: Metrics;
};

type Source = { title: string; url: string; snippet?: string };
type ProviderResult = {
  status: number;
  content?: string;
  sources?: Source[];
  error?: string;
  truncated?: boolean;
};
type Usage = {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
};
type Citation = {
  type?: string;
  title?: string;
  url?: string;
  snippet?: string;
  cited_text?: string;
  end_index?: number;
};
type Block = Citation & {
  error?: unknown;
  text?: string;
  annotations?: Citation[];
  citations?: Citation[];
  content?: Block[];
  action?: { sources?: Citation[] };
};
type ProviderMessage = {
  usage?: Usage;
  status?: string;
  stop_reason?: string;
  incomplete_details?: { reason?: string };
  error?: unknown;
  output?: Block[];
  content?: Block[];
};
type ProviderEvent = {
  type?: string;
  index?: number;
  message?: ProviderMessage;
  response?: ProviderMessage;
  usage?: Usage;
  error?: unknown;
  content_block?: Block;
  delta?:
    | string
    | {
        type?: string;
        text?: string;
        citation?: Citation;
        stop_reason?: string;
      };
};

// Server-side tools can send several result blocks before the text stream.
const maxResponseBytes = 8_000_000;

function providerRequestId(
  headers: Headers,
  provider: ApiProvider,
  key: string,
) {
  const names =
    provider === "anthropic"
      ? ["request-id", "x-request-id"]
      : ["x-request-id", "request-id"];
  for (const name of names) {
    const value = headers.get(name);
    // Opaque IDs only: never expose credential-like or arbitrary header text.
    if (
      value &&
      /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(value) &&
      !/(?:sk[-_]|bearer|api[-_]?key|secret|token)/i.test(value) &&
      !(key && value.toLowerCase().includes(key.toLowerCase()))
    )
      return value;
  }
}

function updateUsage(metrics: Metrics, usage?: Usage, countCached = false) {
  const finite = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= 0;
  if (finite(usage?.input_tokens)) {
    const read = finite(usage.cache_read_input_tokens)
      ? usage.cache_read_input_tokens
      : 0;
    const written = finite(usage.cache_creation_input_tokens)
      ? usage.cache_creation_input_tokens
      : 0;
    metrics.inputTokens =
      usage.input_tokens + (countCached ? read + written : 0);
  }
  if (finite(usage?.output_tokens)) metrics.outputTokens = usage.output_tokens;
}

function recordText(metrics: Metrics, text: string) {
  if (!text) return;
  metrics.firstTokenMs ??= Date.now() - metrics.started;
  metrics.phase = "generating";
  metrics.characters += text.length;
}

function sourceFrom(value: Citation): Source | undefined {
  if (typeof value.url !== "string") return;
  try {
    const parsed = new URL(value.url);
    if (
      !["https:", "http:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password
    )
      return;
    return {
      url: parsed.href,
      title: value.title?.trim() || parsed.hostname,
      snippet: (value.snippet ?? value.cited_text)?.slice(0, 1200),
    };
  } catch {
    // Provider metadata may contain an invalid URL.
  }
}

function collectSources(citations: Citation[], key: string) {
  const sources = new Map<string, Source>();
  for (const citation of citations) {
    const source = sourceFrom(citation);
    if (!source || source.url.includes(key) || sources.has(source.url))
      continue;
    sources.set(source.url, {
      ...source,
      title: source.title.replaceAll(key, "[redacted]"),
      ...(source.snippet
        ? { snippet: source.snippet.replaceAll(key, "[redacted]") }
        : {}),
    });
  }
  return [...sources.values()];
}

function citedResponseText(block: Block) {
  const content = block.text ?? "";
  const characters = Array.from(content);
  const textLength = characters.length;
  const annotations = [...(block.annotations ?? [])]
    .filter((item) => item.type === "url_citation")
    .sort((a, b) => (b.end_index ?? -1) - (a.end_index ?? -1));
  for (const citation of annotations) {
    const source = sourceFrom(citation);
    const index = citation.end_index;
    if (
      !source ||
      index == null ||
      !Number.isInteger(index) ||
      index < 0 ||
      index > textLength ||
      content.includes(source.url)
    )
      continue;
    const title = source.title
      .replace(/([\[\]\\])/g, "\\$1")
      .replace(/\s+/g, " ");
    const url = source.url.replace(/\(/g, "%28").replace(/\)/g, "%29");
    characters.splice(index, 0, ` [${title}](${url})`);
  }
  return characters.join("");
}

async function* chunks(response: Response, signal: AbortSignal) {
  if (!response.body) throw new Error("Missing provider response");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let complete = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      const part = await reader.read();
      if (part.done) {
        complete = true;
        yield decoder.decode();
        return;
      }
      bytes += part.value.byteLength;
      if (bytes > maxResponseBytes)
        throw new Error("Provider response too large");
      yield decoder.decode(part.value, { stream: true });
    }
  } finally {
    if (!complete) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function* readEvents(response: Response, signal: AbortSignal) {
  let pending = "";
  function* consume(final = false) {
    let boundary;
    while (
      (boundary = /\r?\n\r?\n/.exec(pending)) ||
      (final && pending.trim())
    ) {
      const frame = boundary ? pending.slice(0, boundary.index) : pending;
      pending = boundary
        ? pending.slice(boundary.index + boundary[0].length)
        : "";
      const data = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n");
      if (data && data !== "[DONE]") yield JSON.parse(data) as ProviderEvent;
    }
  }
  for await (const chunk of chunks(response, signal)) {
    pending += chunk;
    yield* consume();
  }
  yield* consume(true);
}

async function readJson(
  response: Response,
  signal: AbortSignal,
): Promise<ProviderMessage> {
  let body = "";
  for await (const chunk of chunks(response, signal)) body += chunk;
  return JSON.parse(body) as ProviderMessage;
}

async function readResponses(
  response: Response,
  input: ProviderInput,
): Promise<ProviderMessage> {
  if (!response.headers.get("content-type")?.includes("text/event-stream"))
    return readJson(response, input.signal);
  for await (const event of readEvents(response, input.signal)) {
    if (
      event.type === "response.output_text.delta" &&
      typeof event.delta === "string"
    )
      recordText(input.metrics, event.delta);
    if (
      event.response &&
      !event.error &&
      (event.type === "response.completed" ||
        (event.type === "response.incomplete" &&
          event.response.status === "incomplete" &&
          event.response.incomplete_details?.reason === "max_output_tokens"))
    )
      return event.response;
    if (
      event.error ||
      ["error", "response.failed", "response.incomplete"].includes(
        event.type ?? "",
      )
    ) {
      updateUsage(input.metrics, event.response?.usage ?? event.usage);
      throw new Error("Provider response did not complete");
    }
  }
  throw new Error("Provider stream ended before completion");
}

async function readMessages(
  response: Response,
  input: ProviderInput,
): Promise<ProviderMessage> {
  if (!response.headers.get("content-type")?.includes("text/event-stream"))
    return readJson(response, input.signal);
  const blocks = new Map<number, Block>();
  let reason: string | undefined;
  for await (const event of readEvents(response, input.signal)) {
    if (event.error || event.type === "error") {
      updateUsage(input.metrics, event.usage, true);
      throw new Error("Provider response did not complete");
    }
    if (event.type === "message_start")
      updateUsage(input.metrics, event.message?.usage, true);
    if (event.type === "message_delta") {
      updateUsage(input.metrics, event.usage, true);
      if (typeof event.delta === "object")
        reason = event.delta.stop_reason ?? reason;
    }
    if (event.type === "message_stop")
      return { content: [...blocks.values()], stop_reason: reason };
    if (event.index == null) continue;
    if (event.type === "content_block_start" && event.content_block) {
      const block = event.content_block;
      blocks.set(event.index, block);
      if (block.type === "text" && block.text)
        recordText(input.metrics, block.text);
    }
    const block = blocks.get(event.index);
    const delta = event.delta;
    if (
      event.type !== "content_block_delta" ||
      !block ||
      typeof delta !== "object"
    )
      continue;
    if (delta.type === "text_delta" && typeof delta.text === "string") {
      block.text = (block.text ?? "") + delta.text;
      recordText(input.metrics, delta.text);
    }
    if (delta.type === "citations_delta" && delta.citation)
      (block.citations ??= []).push(delta.citation);
  }
  throw new Error("Provider stream ended before completion");
}

export async function requestProviderModel(
  input: ProviderInput,
): Promise<ProviderResult> {
  const { provider, key, model, prompt, system, search, signal, metrics } =
    input;
  delete metrics.providerRequestId;
  signal.throwIfAborted();
  const useMessages =
    provider === "anthropic" || (provider === "deepseek" && search);
  const base = input.base.replace(/\/+$/, "");
  const url = useMessages
    ? provider === "deepseek"
      ? `${base}/anthropic/v1/messages`
      : `${base.replace(/\/v1$/, "")}/v1/messages`
    : `${base}/responses`;
  const searchLimit = provider === "deepseek" ? 5 : 10;
  const budget = Math.max(
    1,
    Math.min(searchLimit, Math.trunc(input.searchBudget || 5)),
  );
  const instructions = search
    ? system + "\nUse the web search tool and cite the sources it returns."
    : system;
  const body = useMessages
    ? {
        model,
        system: instructions,
        messages: [{ role: "user", content: prompt }],
        max_tokens: input.maxOutputTokens,
        stream: true,
        ...(search
          ? {
              tools: [
                {
                  type: "web_search_20250305",
                  name: "web_search",
                  max_uses: budget,
                },
              ],
            }
          : {}),
        ...(provider === "deepseek" ? { thinking: { type: "disabled" } } : {}),
      }
    : {
        model,
        instructions,
        input: prompt,
        max_output_tokens: input.maxOutputTokens,
        stream: true,
        ...(provider === "openai" ? { store: false } : {}),
        ...(search
          ? {
              tools: [{ type: "web_search" }],
              tool_choice: "required",
              max_tool_calls: budget,
              include: ["web_search_call.action.sources"],
            }
          : {}),
      };
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal,
      headers: useMessages
        ? {
            "Content-Type": "application/json",
            "x-api-key": key,
            "anthropic-version": "2023-06-01",
          }
        : {
            "Content-Type": "application/json",
            Authorization: `Bearer ${key}`,
          },
      body: JSON.stringify(body),
    });
    const requestId = providerRequestId(response.headers, provider, key);
    if (requestId) metrics.providerRequestId = requestId;
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { status: response.status };
    }
    const message = useMessages
      ? await readMessages(response, input)
      : await readResponses(response, input);
    signal.throwIfAborted();
    updateUsage(metrics, message.usage, useMessages);
    const truncated =
      message.stop_reason === "max_tokens" ||
      (message.status === "incomplete" &&
        message.incomplete_details?.reason === "max_output_tokens");
    const limitError = {
      status: 502,
      error: `The model ${model.replaceAll(key, "[redacted]")} reached its output limit (${input.maxOutputTokens} tokens). Increase the output limit or reduce the task scope.`,
    };
    if (truncated && !search) return limitError;
    if (message.stop_reason === "pause_turn")
      return {
        status: 502,
        error: "The provider paused before completing web search.",
      };
    if (
      message.error ||
      ["failed", "cancelled"].includes(message.status ?? "") ||
      (message.status === "incomplete" && !truncated) ||
      (message.stop_reason &&
        !["end_turn", "stop_sequence", "max_tokens"].includes(
          message.stop_reason,
        ))
    )
      return {
        status: 502,
        error: "The provider did not complete its response.",
      };
    const blocks = useMessages
      ? (message.content ?? [])
      : (message.output ?? []).flatMap((block) =>
          block.type === "message" ? (block.content ?? []) : [],
        );
    const hasError = (items: Block[]): boolean =>
      items.some(
        (block) =>
          !!block.error ||
          block.type === "error" ||
          block.type?.endsWith("_error") ||
          (Array.isArray(block.content)
            ? hasError(block.content)
            : !!block.content &&
              typeof block.content === "object" &&
              hasError([block.content])),
      );
    if (hasError(useMessages ? blocks : (message.output ?? [])))
      return {
        status: 502,
        error:
          "The provider returned a tool error before completing its response.",
      };
    if (truncated) {
      const metadata = useMessages
        ? blocks.flatMap((block) => [
            ...(block.citations ?? []),
            ...(block.type === "web_search_tool_result" &&
            Array.isArray(block.content)
              ? block.content
              : []),
          ])
        : (message.output ?? []).flatMap((block) => [
            ...(block.type === "web_search_call"
              ? (block.action?.sources ?? [])
              : []),
            ...(block.type === "message"
              ? (block.content ?? []).flatMap((part) =>
                  (part.annotations ?? []).filter(
                    (item) => item.type === "url_citation",
                  ),
                )
              : []),
          ]);
      const sources = collectSources(
        metadata.filter(
          (item) =>
            (typeof item.title === "string" && !!item.title.trim()) ||
            (typeof item.snippet === "string" && !!item.snippet.trim()) ||
            (typeof item.cited_text === "string" && !!item.cited_text.trim()),
        ),
        key,
      )
        .slice(0, 20)
        .map((source) => ({ ...source, title: source.title.slice(0, 240) }));
      if (!sources.length) return limitError;
      return {
        status: response.status,
        truncated: true,
        content:
          "Output limit reached. Recovered source metadata only. Generated answer text was discarded.\n\n" +
          sources
            .map(
              (source) =>
                `${source.title}\n${source.url}${source.snippet ? `\n${source.snippet}` : ""}`,
            )
            .join("\n\n"),
        sources,
      };
    }
    // Messages can contain a short introduction before search actually runs.
    const lastToolResult = blocks.findLastIndex(
      (block) => block.type === "web_search_tool_result",
    );
    const prose = blocks
      .slice(lastToolResult + 1)
      .filter((block) =>
        useMessages ? block.type === "text" : block.type === "output_text",
      );
    const content = prose
      .map((block) =>
        search && !useMessages ? citedResponseText(block) : (block.text ?? ""),
      )
      .join("\n\n")
      .replaceAll(key, "[redacted]");
    if (!metrics.characters) recordText(metrics, content);
    if (!content.trim())
      return { status: 502, error: "The provider returned no answer text." };
    if (!search) return { status: response.status, content };
    const citations = prose.flatMap((block) =>
      useMessages
        ? (block.citations ?? [])
        : (block.annotations ?? []).filter(
            (item) => item.type === "url_citation",
          ),
    );
    const results = useMessages
      ? blocks.flatMap((block) =>
          block.type === "web_search_tool_result" ? (block.content ?? []) : [],
        )
      : (message.output ?? []).flatMap((block) =>
          block.type === "web_search_call" ? (block.action?.sources ?? []) : [],
        );
    return {
      status: response.status,
      content,
      sources: collectSources([...citations, ...results], key),
    };
  } catch {
    signal.throwIfAborted();
    return {
      status: 502,
      error: "Could not read a complete response from the provider.",
    };
  }
}

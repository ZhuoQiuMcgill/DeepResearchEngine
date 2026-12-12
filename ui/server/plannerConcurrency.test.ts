import { createServer, type Server } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import { plannerPlugin } from "./planner";

const fixture = vi.hoisted(() => ({ pending: [] as any[] }));
vi.mock("./providerRequests", () => ({
  requestProviderModel: vi.fn(
    (request: any) =>
      new Promise((resolve, reject) => {
        const finish = (status = 200, tokens = 1) => {
          request.metrics.inputTokens = tokens;
          request.metrics.outputTokens = tokens * 2;
          resolve({
            status,
            content: "Notes",
            sources: [{ title: "Source", url: "https://example.org" }],
          });
        };
        fixture.pending.push({ request, finish });
        request.signal.addEventListener(
          "abort",
          () => reject(new Error("cancelled")),
          { once: true },
        );
      }),
  ),
}));
let server: Server | undefined;
afterEach(async () => {
  fixture.pending.forEach(({ finish }) => finish());
  server?.closeAllConnections();
  if (server)
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  fixture.pending = [];
});
async function setup() {
  let middleware: any;
  const plugin = plannerPlugin({ OPENAI_API_KEY: "fixture-key" });
  (plugin.configureServer as Function)({
    middlewares: {
      use(value: any) {
        middleware = value;
      },
    },
  });
  server = createServer(
    (req, res) => void middleware(req, res, () => res.end()),
  );
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as any).port}`;
}
const input = (id: string, role = "Searcher") => ({
  question: "Original question",
  profile: "api",
  requestId: id,
  node: { role, label: id, prompt: "Research this" },
  upstream: [],
});
const post = (
  url: string,
  body: any,
  path = "/api/node",
  signal?: AbortSignal,
) =>
  fetch(url + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
const telemetry = async (url: string) =>
  (await fetch(url + "/api/telemetry?profile=api")).json();

it("runs four independent HTTP searches concurrently with isolated metrics and exclusive model changes", async () => {
  const url = await setup();
  // Parse each HTTP body once. Re-use the resolved result for the refill
  // check and for the aggregate assertions instead of teeing the stream.
  const requests = [0, 1, 2, 3].map((id) =>
    post(url, input(String(id))).then((response) => response.json()),
  );
  await vi.waitFor(() => expect(fixture.pending).toHaveLength(4));
  expect((await telemetry(url)).activeRequestCount).toBe(4);
  expect((await post(url, input("overflow"))).status).toBe(429);
  expect((await post(url, input("writer", "Writer"))).status).toBe(429);
  expect((await post(url, { question: "Plan" }, "/api/plan")).status).toBe(429);
  expect((await post(url, {}, "/api/planner")).status).toBe(429);
  fixture.pending[2].finish(200, 23);
  const completed = await requests[2];
  expect(completed.performance.requestId).toBe("2");
  expect(completed.performance.metrics.inputTokens).toBe(23);
  expect((await telemetry(url)).activeRequestCount).toBe(3);
  const extra = post(url, input("extra"));
  await vi.waitFor(() => expect(fixture.pending).toHaveLength(5));
  fixture.pending.forEach(({ finish }, index) => {
    if (index !== 2) finish(200, index + 1);
  });
  const results = await Promise.all(requests);
  expect(results.map((result) => result.performance.requestId)).toEqual([
    "0",
    "1",
    "2",
    "3",
  ]);
  expect(
    results.map((result) => result.performance.metrics.inputTokens),
  ).toEqual([1, 2, 23, 4]);
  expect((await extra).status).toBe(200);
  const idle = await telemetry(url);
  expect(idle.busy).toBe(false);
  expect(idle.activeRequestCount).toBe(0);
  expect(idle.usage.requests).toBe(5);
  expect(idle.usage.inputTokens).toBe(35);
});

it("releases only its own slot after refusal and client abort", async () => {
  const url = await setup();
  const abort = new AbortController();
  const cancelled = post(url, input("cancel"), "/api/node", abort.signal).catch(
    () => null,
  );
  const refused = post(url, input("refuse"));
  await vi.waitFor(() => expect(fixture.pending).toHaveLength(2));
  fixture.pending[1].finish(403);
  expect((await refused).status).toBe(502);
  expect((await telemetry(url)).activeRequestCount).toBe(1);
  abort.abort();
  await cancelled;
  await vi.waitFor(async () =>
    expect((await telemetry(url)).activeRequestCount).toBe(0),
  );
  const writer = post(url, input("writer", "Writer"));
  await vi.waitFor(() => expect(fixture.pending).toHaveLength(3));
  expect((await post(url, input("blocked"))).status).toBe(429);
  fixture.pending[2].finish();
  expect((await writer).status).toBe(200);
  expect((await telemetry(url)).activeRequestCount).toBe(0);
});

it.each([
  ["ebd", 4, 2],
  ["ebd", 16, 4],
  ["baseline", 7, 5],
  ["baseline", 16, 6],
] as const)(
  "accepts ready %s searches within a %i-agent API budget (ceiling %i)",
  async (strategy, agentBudget, count) => {
    const url = await setup();
    const submit = (id: string) =>
      post(url, { ...input(id), agentBudget, strategy });
    const jobs = Array.from({ length: count }, (_, i) => submit(String(i)));
    await vi.waitFor(() => expect(fixture.pending).toHaveLength(count));
    expect((await telemetry(url)).activeRequestCount).toBe(count);
    expect((await submit("overflow")).status).toBe(429);
    fixture.pending.forEach(({ finish }) => finish());
    expect((await Promise.all(jobs)).every((r) => r.ok)).toBe(true);
  },
);

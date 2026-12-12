import { afterEach, expect, it, vi } from "vitest";
import { createPublicSearch } from "./execution";
import { newsCitations } from "./newsCitations";

const request = () => new AbortController().signal;
const question = "what is the best stock to buy in recent month for tech?";
const challenged = () => new Response("Challenge", { status: 202 });
const link = "https://news.google.com/rss/articles/opaque-token?oc=5";
function feed() {
  const item = (url: string, date: number) =>
    "<item><title>Tech market</title><link>" +
    url +
    "</link><pubDate>" +
    new Date(date).toUTCString() +
    "</pubDate></item>";
  return new Response(
    "<rss><channel>" +
      item("javascript:void", Date.now()) +
      item("https://old.example", 0) +
      item(link, Date.now()) +
      item(link, Date.now()) +
      item("https://news.example", Date.now()) +
      "</channel></rss>",
  );
}
afterEach(() => vi.unstubAllGlobals());

it("uses dated hosted headlines when challenged, honors limits and cools down across nodes", async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(challenged)
    .mockImplementation(feed);
  vi.stubGlobal("fetch", fetch);
  const run = createPublicSearch();
  const first = await run(
    question,
    1,
    request(),
    "AI & Semiconductor Performance",
  );
  expect(first.sourceScope).toContain("Google News · news headlines only");
  expect(first.sources).toMatchObject([
    {
      url: link,
      title: "Tech market",
      snippet: expect.stringContaining("Headline only"),
    },
  ]);
  const second = await run(question, 4, request(), "Find sources");
  expect(second.sources).toHaveLength(2);
  expect(fetch).toHaveBeenCalledTimes(3);
  const [u, init] = fetch.mock.calls[2];
  expect(u.hostname).toBe("news.google.com");
  expect(u.searchParams.get("q")).toBe("stock tech when:30d");
  expect(init.headers).not.toHaveProperty("Authorization");
});

it("tries another news index on 429 without retrying the same service or using old background material", async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(challenged)
    .mockResolvedValueOnce(new Response("", { status: 429 }))
    .mockResolvedValueOnce(
      Response.json({
        articles: [
          {
            title: "New listing",
            url: "https://site.example/news",
            seendate: "20261210T000000Z",
          },
        ],
      }),
    );
  vi.stubGlobal("fetch", fetch);
  const result = await createPublicSearch()(
    question,
    3,
    request(),
    "Semiconductor industry",
  );
  expect(result.sourceScope).toContain("GDELT");
  expect(fetch.mock.calls[2][0].hostname).toBe("api.gdeltproject.org");
  expect(result.sources[0].snippet).toContain("2026-12-10");
});

it("uses Wikipedia excerpts for background and never requests the article", async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(
      Response.json({
        pages: [
          {
            title: "Solar cell",
            key: "Solar_cell",
            excerpt: "A <span>cell</span>",
          },
        ],
      }),
    );
  vi.stubGlobal("fetch", fetch);
  const result = await createPublicSearch()(
    "How does a solar cell work?",
    2,
    request(),
  );
  expect(result.sources).toEqual([
    {
      title: "Solar cell",
      url: "https://en.wikipedia.org/wiki/Solar_cell",
      snippet: "A cell",
    },
  ]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("falls back to publication records without inventing an abstract", async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(challenged)
    .mockResolvedValueOnce(Response.json({ pages: [] }))
    .mockResolvedValueOnce(
      Response.json({
        message: {
          items: [
            { title: ["Design study"], URL: "https://doi.org/10.1000/demo" },
          ],
        },
      }),
    );
  vi.stubGlobal("fetch", fetch);
  const result = await createPublicSearch()("Design methods", 2, request());
  expect(result.sourceScope).toContain("Crossref");
  expect(result.sources[0].snippet).toContain("No abstract");
});

it("aborts immediately, including when a public provider ignores cancellation", async () => {
  const controller = new AbortController();
  const fetch = vi
    .fn()
    .mockImplementationOnce(challenged)
    .mockImplementationOnce(() => {
      controller.abort();
      return feed();
    });
  vi.stubGlobal("fetch", fetch);
  await expect(
    createPublicSearch()(question, 2, controller.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("resolves only known news tokens to their exact original links per call", () => {
  const refs = newsCitations();
  expect(refs.shorten(link)).toBe("[[NEWS1]]");
  expect(refs.notes("Title (" + link + ")")).toBe("Title ([[NEWS1]])");
  expect(refs.restore("[[NEWS1]] [[NEWS9]]")).toBe(
    "[News 1](" + link + ") [[NEWS9]]",
  );
  expect(newsCitations().restore("[[NEWS1]]")).toBe("[[NEWS1]]");
  expect(refs.shorten("https://publisher.example")).toBe(
    "https://publisher.example",
  );
});

it("uses the focused DuckDuckGo query and reports the real provider", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(
        '<div class="result"><a class="result__a" href="https://example.org/solar">Solar</a><div class="result__snippet">Solar cells</div></div>',
      ),
    );
  vi.stubGlobal("fetch", fetch);
  const result = await createPublicSearch()(
    "Compare solar and wind",
    2,
    request(),
    "Searcher 1",
    "solar cell efficiency",
  );
  expect(new URL(fetch.mock.calls[0][0]).searchParams.get("q")).toBe(
    "solar cell efficiency",
  );
  expect(result.tool).toEqual({
    name: "DuckDuckGo",
    query: "solar cell efficiency",
  });
});

it("keeps a focused fallback on its topic while preserving the question's currency intent", async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(challenged)
    .mockImplementation(feed);
  vi.stubGlobal("fetch", fetch);
  const result = await createPublicSearch()(
    "Latest solar and wind news",
    2,
    request(),
    "Generic Searcher",
    "wind turbine reliability",
  );
  const endpoint = fetch.mock.calls[1][0] as URL;
  expect(endpoint.searchParams.get("q")).toBe("wind turbine when:30d");
  expect(result.tool).toEqual({ name: "Google News", query: "wind turbine" });
  expect(endpoint.searchParams.get("q")).not.toContain("solar");
});

it("tries real focused indexes before bundled references and reports the selected index query", async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(challenged)
    .mockResolvedValueOnce(
      Response.json({
        pages: [
          {
            title: "Environment-based design",
            key: "Environment-based_design",
            excerpt: "Design methodology",
          },
        ],
      }),
    );
  vi.stubGlobal("fetch", fetch);
  const result = await createPublicSearch()(
    "What is EBD (Environment Based Design)?",
    2,
    request(),
    "Searcher",
    "environment based design conflicts",
  );
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(result.tool).toEqual({
    name: "Wikipedia",
    query: "environment based design",
  });
  expect(result.sourceScope).toContain("background excerpts only");
});

it("labels bundled fallback and prioritizes the focused documentation topic", async () => {
  const fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
  vi.stubGlobal("fetch", fetch);
  const result = await createPublicSearch()(
    "Compare Wikipedia and OpenStreetMap quality",
    1,
    request(),
    "Searcher",
    "Wikipedia watchlist quality",
  );
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(result.sources[0].title).toBe("Wikipedia: Watchlists");
  expect(result.tool).toEqual({
    name: "Bundled references",
    query: "Wikipedia watchlist quality",
  });
  expect(result.sourceScope).toContain("web search unavailable");
});

it("prioritizes a specific bundled EBD application after real providers fail", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
  const result = await createPublicSearch()(
    "What is EBD (Environment Based Design)?",
    1,
    request(),
    "Searcher",
    "EBD TRIZ",
  );
  expect(result.sources[0].title).toContain("TRIZ");
  expect(result.tool).toEqual({
    name: "Bundled references",
    query: "EBD TRIZ",
  });
});

it("does not substitute original-question bundles for an unrelated focused query", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
  await expect(
    createPublicSearch()(
      "What is EBD (Environment Based Design)?",
      2,
      request(),
      "Searcher",
      "solar cell efficiency",
    ),
  ).rejects.toThrow("No sources available");
});

it("preserves aborts instead of returning focused bundled references", async () => {
  const controller = new AbortController();
  const fetch = vi
    .fn()
    .mockImplementationOnce(challenged)
    .mockImplementationOnce(() => {
      controller.abort();
      throw new Error("offline");
    });
  vi.stubGlobal("fetch", fetch);
  await expect(
    createPublicSearch()(
      "What is EBD (Environment Based Design)?",
      2,
      controller.signal,
      "Searcher",
      "EBD TRIZ",
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
});

it("keeps the legacy bundled shortcut when no focused query is supplied", async () => {
  const fetch = vi.fn().mockImplementationOnce(challenged);
  vi.stubGlobal("fetch", fetch);
  const result = await createPublicSearch()(
    "What is EBD (Environment Based Design)?",
    1,
    request(),
    "Find sources",
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(result.sources[0].title).toContain("Zeng, 2015");
  expect(result.tool?.name).toBe("Bundled references");
});

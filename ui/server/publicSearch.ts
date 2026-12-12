// Structured results from hosted indexes for Studio local models only.
// Never request the URLs returned by an index, or forward provider credentials.
import { load } from "cheerio";

type Hit = { title: string; url: string; snippet: string };
type Index = {
  name: string;
  query: string;
  endpoint: URL;
  scope: string;
  rss?: boolean;
  results: (data: unknown) => Hit[];
};

const stop = new Set(
  (
    "the and for that this are you your which what where how when why would can should could from with " +
    "about into recent recently latest today last month year week days best buy any these over past " +
    "look find sources source report research search serach results news updates current write give tell " +
    "compare explain get show please list summarize summary using only other more most final agent agents single writing direct identify investigate explore analyze gather evaluate top performing comparison performance overview analysis trends "
  )
    .trim()
    .split(/\s+/),
);

function keywords(text: string) {
  const parts = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [
    ...new Set(
      parts.filter(
        (w) =>
          !stop.has(w) &&
          (w.length >= 3 ||
            /^(ai|uk|us|ml|ev)$/i.test(w) ||
            /\p{Script=Han}/u.test(w)),
      ),
    ),
  ];
}
function text(value: unknown) {
  return typeof value === "string"
    ? load(value.slice(0, 6000))
        .text()
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 1200)
    : "";
}

function validHits(items: Hit[], limit: number) {
  const unique = new Map<string, Hit>();
  for (const hit of items) {
    if (!hit.title || !hit.url || hit.url.length > 3000) continue;
    try {
      const url = new URL(hit.url);
      if (
        !/^https?:$/.test(url.protocol) ||
        url.username ||
        url.password ||
        unique.has(url.href)
      )
        continue;
      unique.set(url.href, { ...hit, url: url.href });
      if (unique.size >= limit) break;
    } catch {
      /* Ignore malformed records. */
    }
  }
  return [...unique.values()];
}

function newsFeed(query: string): Index {
  const endpoint = new URL("https://news.google.com/rss/search");
  endpoint.search = new URLSearchParams({
    q: query + " when:30d",
    hl: "en-CA",
    gl: "CA",
    ceid: "CA:en",
  }).toString();
  return {
    name: "Google News",
    query,
    endpoint,
    rss: true,
    scope: "news headlines only, last 30 days",
    results(data) {
      if (typeof data !== "string" || data.length > 2_000_000) return [];
      const $ = load(data, { xml: true });
      const hits: Hit[] = [];
      $("channel > item").each((_, item) => {
        const record = $(item);
        const published = Date.parse(record.children("pubDate").text());
        if (
          !Number.isFinite(published) ||
          published > Date.now() + 86400000 ||
          published < Date.now() - 30 * 86400000
        )
          return;
        hits.push({
          title: text(record.children("title").text()),
          url: record.children("link").text().trim(),
          snippet:
            "Headline only. Published " +
            new Date(published).toISOString().slice(0, 10) +
            ". No article text or market data.",
        });
      });
      return hits;
    },
  };
}

type NewsArticle = { title?: string; url?: string; seendate?: string };
function news(query: string, limit: number): Index {
  const endpoint = new URL("https://api.gdeltproject.org/api/v2/doc/doc");
  endpoint.search = new URLSearchParams({
    query,
    mode: "ArtList",
    format: "json",
    timespan: "30d",
    maxrecords: String(Math.max(5, limit)),
  }).toString();
  return {
    name: "GDELT",
    query,
    endpoint,
    scope: "news headlines only, last 30 days",
    results(data) {
      const articles = (data as { articles?: NewsArticle[] })?.articles;
      if (!Array.isArray(articles)) return [];
      return articles.map((a) => ({
        title: text(a?.title),
        url: typeof a?.url === "string" ? a.url : "",
        snippet:
          "Headline only. Indexed " +
          (a?.seendate?.replace(/^(\d{4})(\d{2})(\d{2}).*/, "$1-$2-$3") ||
            "at an unspecified time") +
          ". No article text or market data.",
      }));
    },
  };
}

type WikiPage = { key?: string; title?: string; excerpt?: string };
function encyclopedia(query: string, limit: number): Index {
  const language = /\p{Script=Han}/u.test(query) ? "zh" : "en";
  const endpoint = new URL(
    "https://" + language + ".wikipedia.org/w/rest.php/v1/search/page",
  );
  endpoint.search = new URLSearchParams({
    q: query,
    limit: String(limit),
  }).toString();
  return {
    name: "Wikipedia",
    query,
    endpoint,
    scope: "background excerpts only",
    results(data) {
      const pages = (data as { pages?: WikiPage[] })?.pages;
      if (!Array.isArray(pages)) return [];
      return pages
        .map((p) => ({
          title: text(p?.title),
          url: p?.key
            ? endpoint.origin + "/wiki/" + encodeURIComponent(p.key)
            : "",
          snippet: text(p?.excerpt),
        }))
        .filter((h) => h.snippet);
    },
  };
}

type Work = {
  title?: string[];
  URL?: string;
  abstract?: string;
  published?: { "date-parts"?: number[][] };
};
function papers(query: string, limit: number): Index {
  const endpoint = new URL("https://api.crossref.org/works");
  endpoint.search = new URLSearchParams({
    "query.bibliographic": query,
    rows: String(limit),
    select: "title,URL,abstract,published",
  }).toString();
  return {
    name: "Crossref",
    query,
    endpoint,
    scope: "publication metadata and available abstracts only",
    results(data) {
      const items = (data as { message?: { items?: Work[] } })?.message?.items;
      if (!Array.isArray(items)) return [];
      return items.map((p) => ({
        title: text(p?.title?.[0]),
        url: typeof p?.URL === "string" ? p.URL : "",
        snippet: [
          p?.published?.["date-parts"]?.[0]?.join("-"),
          text(p?.abstract) ||
            "Bibliographic record only. No abstract returned.",
        ]
          .filter(Boolean)
          .join(" · "),
      }));
    },
  };
}

export async function publicFallback(
  question: string,
  task: string,
  limit: number,
  signal: AbortSignal,
  reason: string,
  focusedQuery?: string,
) {
  // Keep the submitted question intact in the run. Only the hosted query is shortened.
  const focused = focusedQuery?.trim();
  const terms = keywords((focused || question).slice(0, 400));
  const focus = focused ? [] : keywords(task.slice(0, 120));
  const topic = [...new Set([...terms.slice(0, 3), ...focus.slice(0, 2)])]
    .join(" ")
    .slice(0, 150);
  const current =
    /\b(?:today|news|recent(?:ly)?|latest|yesterday|current|this (?:week|month|year)|(?:past|last) \d+ days?|stocks?|earnings|release[sd]?)\b|最新|最近|股价|新闻|今天|本月/i.test(
      question + " " + task + " " + (focused || ""),
    );
  const indexes: Index[] = [];
  if (topic) {
    if (current) {
      const query = [...new Set([...terms, ...focus])]
        .filter((w) => w.length > 2 || /\p{Script=Han}/u.test(w))
        .slice(0, 2)
        .join(" ");
      const headlineQuery = [
        ...new Set([...terms.slice(0, 2), ...focus.slice(0, 1)]),
      ].join(" ");
      if (headlineQuery) indexes.push(newsFeed(headlineQuery));
      if (query && query !== headlineQuery) indexes.push(newsFeed(query));
      if (query) indexes.push(news(query, limit));
    } else {
      const reference = encyclopedia(topic, limit),
        research = papers(topic, limit);
      if (
        /\b(?:research|studies|papers?|academic|scientific)\b/i.test(question)
      )
        indexes.push(research, reference);
      else indexes.push(reference, research);
    }
  }
  const failures = [reason];
  const limited = new Set<string>();
  for (const index of indexes) {
    signal.throwIfAborted();
    if (limited.has(index.name)) continue;
    try {
      const response = await fetch(index.endpoint, {
        redirect: "error",
        headers: {
          "User-Agent":
            "INSE691-ResearchStudio/1.0 (https://github.com/ZhuoQiuMcgill/DeepResearchEngine)",
          Accept: index.rss
            ? "application/rss+xml, application/xml"
            : "application/json",
        },
        signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]),
      });
      if (!response.ok) {
        await response.body?.cancel();
        failures.push(index.name + " HTTP " + response.status);
        if (response.status === 429) limited.add(index.name);
        continue;
      }
      const sources = validHits(
        index.results(
          index.rss ? await response.text() : await response.json(),
        ),
        limit,
      );
      signal.throwIfAborted();
      if (sources.length)
        return {
          sources,
          tool: { name: index.name, query: index.query },
          sourceScope:
            index.name + " · " + index.scope + " · query “" + index.query + "”",
        };
      failures.push(index.name + " returned no usable results");
    } catch (error) {
      signal.throwIfAborted();
      failures.push(
        index.name +
          (error instanceof SyntaxError
            ? " returned no usable results"
            : error instanceof Error && error.name === "TimeoutError"
              ? " timed out"
              : " unavailable"),
      );
    }
  }
  throw new Error(
    failures.join(". ") + ". No sources available for this task.",
  );
}

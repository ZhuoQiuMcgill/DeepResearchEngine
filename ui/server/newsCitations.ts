// Per model call only. Long opaque links tend to be corrupted when copied by a local model.
// The source ledger keeps the original URLs. Never match an invented link by similarity.
export function newsCitations() {
  const links = new Map<string, string>();
  const markers = new Map<string, string>();
  const shorten = (url: string) => {
    if (!url.startsWith("https://news.google.com/rss/articles/")) return url;
    const existing = markers.get(url);
    if (existing) return existing;
    const id = "[[NEWS" + (links.size + 1) + "]]";
    markers.set(url, id);
    links.set(id, url);
    return id;
  };
  return {
    shorten,
    notes(value: string) {
      return value.replace(
        /https:\/\/news\.google\.com\/rss\/articles\/[A-Za-z0-9_?=&%+~-]+/g,
        shorten,
      );
    },
    instructions() {
      return links.size
        ? " Cite news headlines with the exact standalone identifiers supplied (for example [[NEWS1]]). Do not create links or add parentheses around those identifiers. The app links them after generation. These are headlines and publication dates only. Explicitly state this limitation in the answer."
        : "";
    },
    restore(value: string) {
      return value.replace(/\[\[NEWS(\d+)\]\]/g, (id, number) => {
        const url = links.get(id);
        return url ? "[News " + number + "](" + url + ")" : id;
      });
    },
  };
}

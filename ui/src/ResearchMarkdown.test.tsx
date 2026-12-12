import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ResearchMarkdown } from "./ResearchMarkdown";

const link = "[MoatMap](https://example.org/page)";
const known = new Set(["https://example.org/page"]);
const render = (text: string, recorded = known) =>
  renderToStaticMarkup(<ResearchMarkdown text={text} recorded={recorded} />);

it("marks the explicit access disclaimer only on the relevant link, even when search recorded a snippet", () => {
  const html = render("- **Cited but Not Accessed:** " + link + "\n- " + link);
  expect(html.match(/citation-caution/g)).toHaveLength(1);
  expect(html).toContain("The report says");
  expect(html).not.toContain("No source record");
  expect(render(link + " (not accessed)")).toContain("citation-caution");
  expect(render("未访问：" + link)).toContain("citation-caution");
});

it("distinguishes missing provenance from a declaration of non-access", () => {
  const html = render(link, new Set());
  expect(html).toContain("No source record");
  expect(html).not.toContain("not accessed");
  expect(html).toContain('rel="noopener noreferrer"');
  expect(render(link, known)).not.toContain("citation-caution");
  expect(render("[Recorded](https://example.org/page?utm_source=test#section)")).not.toContain("citation-caution");
});

it("keeps links inert for unsafe protocols and suppresses embedded images", () => {
  const html = render("[bad](javascript:example) ![Chart](https://example.org/chart.png)");
  expect(html).not.toContain("href=");
  expect(html).not.toContain("<img");
});

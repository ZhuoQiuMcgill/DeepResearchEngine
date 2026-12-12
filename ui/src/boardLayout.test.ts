import { expect, it } from "vitest";
import { createNode } from "./workflow";
import { boardLayout, cardHeight, cardWidth } from "./boardLayout";

const n = (id: string) => createNode("Searcher", id, 0, 0);
const link = (source: string, target: string) => ({
  id: source + target,
  source,
  target,
});

it("places each worker to the right of every dependency even in unordered graphs", () => {
  const { cards, links } = boardLayout(["writer", "s1", "p", "s2"].map(n), [
    link("p", "s1"),
    link("p", "s2"),
    link("s1", "writer"),
    link("s2", "writer"),
    link("p", "writer"),
  ]);
  for (const edge of links) {
    const a = cards.find((c) => c.node.id === edge.source)!;
    const b = cards.find((c) => c.node.id === edge.target)!;
    expect(b.left).toBeGreaterThan(a.left + cardWidth);
  }
  const pair = cards.filter((c) => c.node.id.startsWith("s"));
  expect(pair[0].left).toBe(pair[1].left);
  expect(pair[1].top - pair[0].top).toBeGreaterThan(cardHeight);
  expect(links).toHaveLength(4);
  expect(
    links.some((edge) => edge.source === "p" && edge.target === "writer"),
  ).toBe(false);
});

it("does not draw future tasks or their connectors before they are revealed", () => {
  const early = boardLayout([n("start")], [link("start", "later")]);
  expect(early.cards.map((c) => c.node.id)).toEqual(["start"]);
  expect(early.links).toEqual([]);
  const late = boardLayout([n("start"), n("later")], [link("start", "later")]);
  expect(late.width).toBeGreaterThan(early.width);
  expect(late.links).toHaveLength(1);
});

it("draws only the review and follow-up sequence while retaining writer inputs", () => {
  const ids = ["plan", "a", "b", "analyst", "review", "c", "d", "writer"];
  const edges = [
    link("plan", "a"),
    link("plan", "b"),
    link("a", "analyst"),
    link("b", "analyst"),
    link("analyst", "review"),
    link("analyst", "writer"),
    link("review", "writer"),
    link("review", "c"),
    link("review", "d"),
    link("c", "writer"),
    link("d", "writer"),
  ];
  const before = JSON.stringify(edges);
  const { links } = boardLayout(ids.map(n), edges);
  expect(
    links.filter((e) => e.target === "writer").map((e) => e.source),
  ).toEqual(["c", "d"]);
  expect(
    links.filter((e) => e.source === "analyst").map((e) => e.target),
  ).toEqual(["review"]);
  expect(links).toHaveLength(9);
  expect(JSON.stringify(edges)).toBe(before);
  // A direct analyst handoff stays visible when no review is scheduled.
  expect(
    boardLayout(["analyst", "writer"].map(n), edges).links.map((e) => e.id),
  ).toEqual(["analystwriter"]);
});
it("keeps independent long connections in the nearest open row gap", () => {
  const { links, cards } = boardLayout(["left", "a", "b", "writer"].map(n), [
    link("left", "a"),
    link("a", "b"),
    link("b", "writer"),
    link("independent", "writer"),
  ]);
  expect(links).toHaveLength(3);
  const extra = boardLayout(
    [...cards.map((c) => c.node), n("independent")],
    [
      link("left", "a"),
      link("a", "b"),
      link("b", "writer"),
      link("independent", "writer"),
      link("independent", "writer"),
    ],
  );
  const shortcut = extra.links.filter((l) => l.source === "independent");
  expect(shortcut).toHaveLength(1);
  expect(shortcut[0].path).not.toMatch(/NaN|undefined/);
  const bottom = extra.cards.find((c) => c.node.id === "b")!.top + cardHeight;
  expect(shortcut[0].path).toContain(" " + (bottom + 11) + " ");
});

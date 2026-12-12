import type { ResearchNode, Workflow } from "./workflow";

export const cardWidth = 212;
export const cardHeight = 118;
const columnGap = 60;
const rowGap = 22;
const margin = 38;
// The canvas shows the sequence of work. The original DAG still carries
// every dependency and is used for execution, inspection and saved runs.
function visibleEdges(
  edges: Workflow["edges"],
  orderedIds: string[],
  parents: Map<string, string[]>,
) {
  const ancestors = new Map<string, Set<string>>();
  const direct = new Map<string, Set<string>>();
  for (const id of orderedIds) {
    const incoming = new Set(parents.get(id));
    const indirect = new Set<string>();
    for (const parent of incoming) {
      for (const ancestor of ancestors.get(parent) ?? [])
        indirect.add(ancestor);
    }
    direct.set(
      id,
      new Set([...incoming].filter((parent) => !indirect.has(parent))),
    );
    ancestors.set(id, new Set([...indirect, ...incoming]));
  }
  // Duplicate pairs have no additional visual meaning.
  return edges.filter(({ source, target }) =>
    direct.get(target)?.delete(source),
  );
}

// Gentle, horizontal tangents on entry and exit. In a large fan a single
// rounded spine keeps the outer branches clear of the inner cards.
function segment(x: number, y: number, end: number, ey: number, spine = false) {
  if (y === ey) return "H" + end;
  const mid = (x + end) / 2;
  if (!spine) {
    const bend = (end - x) * 0.57;
    return `C${x + bend} ${y} ${end - bend} ${ey} ${end} ${ey}`;
  }
  const r = Math.min(15, (end - x) / 2 - 2, Math.abs(ey - y) / 2);
  const turn = Math.sign(ey - y) * r;
  return `H${mid - r} Q${mid} ${y} ${mid} ${y + turn} V${ey - turn} Q${mid} ${ey} ${mid + r} ${ey} H${end}`;
}

function clearLane(y: number, ey: number, obstacles: { top: number }[]) {
  const centre = (y + ey) / 2;
  const gap = rowGap / 2;
  const options = [
    centre,
    y,
    ey,
    ...obstacles.flatMap(({ top }) => [top - gap, top + cardHeight + gap]),
  ];
  return options
    .filter((lane) =>
      obstacles.every(
        ({ top }) => lane <= top - gap || lane >= top + cardHeight + gap,
      ),
    )
    .sort((a, b) => Math.abs(centre - a) - Math.abs(centre - b))[0];
}

export function boardLayout(nodes: ResearchNode[], edges: Workflow["edges"]) {
  const parents = new Map(nodes.map((node) => [node.id, [] as string[]]));
  for (const { source, target } of edges) {
    if (parents.has(source)) parents.get(target)?.push(source);
  }
  const depth = new Map<string, number>();
  function rank(id: string): number {
    const known = depth.get(id);
    if (known !== undefined) return known;
    depth.set(id, 0);
    const result = Math.max(
      0,
      ...(parents.get(id) ?? []).map((parent) => rank(parent) + 1),
    );
    depth.set(id, result);
    return result;
  }

  const columns: ResearchNode[][] = [];
  for (const node of nodes) (columns[rank(node.id)] ??= []).push(node);
  const rows = Math.max(1, ...columns.map((col) => col.length));
  const pitch = cardHeight + rowGap;
  const height = 2 * margin + rows * pitch - rowGap;
  const width =
    2 * margin +
    Math.max(1, columns.length) * (cardWidth + columnGap) -
    columnGap;
  const cards = columns.flatMap((col, index) =>
    col.map((node, i) => ({
      node,
      index,
      left: margin + index * (cardWidth + columnGap),
      top: margin + ((rows - col.length) / 2 + i) * pitch,
    })),
  );
  const positions = new Map(cards.map((card) => [card.node.id, card]));
  const reduced = visibleEdges(
    edges,
    cards.map(({ node }) => node.id),
    parents,
  );
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, number>();
  for (const { source, target } of reduced) {
    incoming.set(target, (incoming.get(target) ?? 0) + 1);
    outgoing.set(source, (outgoing.get(source) ?? 0) + 1);
  }
  const links = reduced.flatMap((edge) => {
    const from = positions.get(edge.source),
      to = positions.get(edge.target);
    if (!from || !to) return [];
    const x = from.left + cardWidth,
      y = from.top + cardHeight / 2;
    const end = to.left,
      ey = to.top + cardHeight / 2;
    const fanOut = outgoing.get(edge.source)!;
    const fanIn = incoming.get(edge.target)!;
    const tree = Math.max(fanIn, fanOut) >= 3 && Math.min(fanIn, fanOut) === 1;
    let path = `M${x} ${y} `;
    if (to.index - from.index > 1) {
      // A real shortcut without an alternate path must stay visible. Prefer
      // the nearest free row gap instead of sending every line over the board.
      const lane = clearLane(
        y,
        ey,
        cards.filter((c) => c.index > from.index && c.index < to.index),
      );
      path +=
        segment(x, y, x + columnGap, lane, true) +
        " H" +
        (end - columnGap) +
        " " +
        segment(end - columnGap, lane, end, ey, true);
    } else path += segment(x, y, end, ey, tree);
    return [{ ...edge, path }];
  });
  return { width, height, cards, links, incoming, outgoing };
}

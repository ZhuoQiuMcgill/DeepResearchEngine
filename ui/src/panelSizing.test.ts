import { it, expect } from "vitest";
import { panelSizing } from "./panelSizing";
import { searchCapacity } from "../searchCapacity";

it("honors each panel's saved width and leaves room for the canvas", () => {
  const saved = { left: 264, right: 760 };
  const roomy = panelSizing(1650, true, true, saved);
  expect(roomy.left.value).toBe(264);
  expect(roomy.right.value).toBe(760);
  const narrow = panelSizing(1150, true, true, saved);
  expect(1150 - narrow.left.value - narrow.right.value).toBeGreaterThanOrEqual(
    480,
  );
  expect(panelSizing(1650, true, true, saved)).toEqual(roomy);
});
it("lets either side reclaim space and limits dragging before the panels overlap", () => {
  for (const width of [701, 809, 1000, 1101, 1280, 1512, 1920]) {
    for (const [left, right] of [
      [false, true],
      [true, false],
      [width > 1100, true],
    ]) {
      const sizes = panelSizing(width, left, right, {
        left: 5000,
        right: 5000,
      });
      expect(
        width - sizes.left.value - sizes.right.value,
      ).toBeGreaterThanOrEqual(Math.min(480, Math.round(width * 0.53)));
      for (const side of [sizes.left, sizes.right]) {
        if (side.value > 0) expect(side.value).toBeGreaterThanOrEqual(side.min);
        expect(side.value).toBeLessThanOrEqual(side.max);
      }
    }
  }
  expect(panelSizing(1200, false, true, {}).right.max).toBeGreaterThan(
    panelSizing(1200, true, true, {}).right.max,
  );
});
it("enforces the strategy's wave size even on a very large budget", () => {
  expect(searchCapacity("ebd", 64)).toBe(4);
  expect(searchCapacity("baseline", 64)).toBe(6);
  expect(searchCapacity("baseline", 5)).toBe(3);
  expect(searchCapacity("ebd", 2)).toBe(1);
});

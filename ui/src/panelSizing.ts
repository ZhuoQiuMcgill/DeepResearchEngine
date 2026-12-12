export type Side = "left" | "right";
export type PanelSizes = Partial<Record<Side, number>>;

export const clamp = (n: number, low: number, high: number) =>
  Math.max(low, Math.min(high, Math.round(n)));

// Compute visible sizes from preferences without overwriting them when a
// window gets smaller. On phones the panels stack and CSS supplies the width.
export function panelSizing(
  width: number,
  leftOpen: boolean,
  rightOpen: boolean,
  saved: PanelSizes,
) {
  const minLeft = 204,
    minRight = 294;
  const canvas = Math.min(480, Math.round(width * 0.53));
  const space = Math.max(
    width - canvas,
    (leftOpen ? minLeft : 0) + (rightOpen ? minRight : 0),
  );
  const defaultLeft = clamp(width * 0.178, 216, 254);
  const defaultRight = clamp(width * 0.27, 320, 440);
  const left = leftOpen
    ? clamp(
        saved.left ?? defaultLeft,
        minLeft,
        Math.min(460, space - (rightOpen ? minRight : 0)),
      )
    : 0;
  const right = rightOpen
    ? clamp(saved.right ?? defaultRight, minRight, Math.min(920, space - left))
    : 0;
  return {
    left: { value: left, min: minLeft, max: Math.min(460, space - right) },
    right: { value: right, min: minRight, max: Math.min(920, space - left) },
  };
}

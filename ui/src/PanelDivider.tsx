import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { clamp, panelSizing, type Side, type PanelSizes } from "./panelSizing";

const preference = "studio.panelWidths.v1";
function readSizes(): PanelSizes {
  const sizes: PanelSizes = {};
  try {
    const saved = JSON.parse(localStorage.getItem(preference) || "{}");
    for (const side of ["left", "right"] as const)
      if (Number.isFinite(saved?.[side])) sizes[side] = saved[side];
  } catch {
    /* Private browsing or invalid saved preferences. */
  }
  return sizes;
}

export function usePanelSizes(left: boolean, right: boolean) {
  const [saved, setSaved] = useState(readSizes);
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  const sizes = panelSizing(width, left, right, saved);
  function props(side: Side) {
    return {
      side,
      ...sizes[side],
      onCommit(next?: number) {
        const updated = { ...saved, [side]: next };
        setSaved(updated);
        try {
          localStorage.setItem(preference, JSON.stringify(updated));
        } catch {
          /* Session only. */
        }
      },
    };
  }
  const style = {
    "--left-width": sizes.left.value + "px",
    "--right-width": sizes.right.value + "px",
  } as CSSProperties;
  return { style, props };
}

type DividerProps = {
  side: Side;
  value: number;
  min: number;
  max: number;
  onCommit: (width?: number) => void;
};
export function PanelDivider({
  side,
  value,
  min,
  max,
  onCommit,
}: DividerProps) {
  const left = side === "left";
  const label = left ? "sessions" : "inspector";
  const drag = useRef<{
    id: number;
    start: number;
    width: number;
    next: number;
  }>();
  const direction = left ? 1 : -1;
  function preview(el: HTMLDivElement, size?: number) {
    // Keep the expensive inspector Markdown out of the pointer-move loop.
    const container = el.parentElement!;
    if (size === undefined) {
      container.style.removeProperty("--drag-" + side);
      container.removeAttribute("data-resizing");
    } else {
      container.style.setProperty("--drag-" + side, size + "px");
      container.dataset.resizing = side;
    }
  }
  function finish(el: HTMLDivElement, commit: boolean) {
    const current = drag.current;
    if (!current) return;
    drag.current = undefined;
    preview(el);
    if (el.hasPointerCapture(current.id)) el.releasePointerCapture(current.id);
    if (commit) onCommit(current.next);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.id !== e.pointerId) return;
    current.next = clamp(
      current.width + direction * (e.clientX - current.start),
      min,
      max,
    );
    preview(e.currentTarget, current.next);
  }
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const parent = el.parentElement!;
    return () => {
      if (parent.dataset.resizing === side) {
        parent.style.removeProperty("--drag-" + side);
        parent.removeAttribute("data-resizing");
      }
    };
  }, [side]);
  return (
    <div
      className="panel-divider"
      ref={ref}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-controls={left ? "session-panel" : "inspector-panel"}
      aria-label={"Resize " + label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={value + " pixels"}
      title={"Drag to resize " + label + " · Double-click to reset"}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0 || drag.current) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {
          id: e.pointerId,
          start: e.clientX,
          width: value,
          next: value,
        };
        preview(e.currentTarget, value);
      }}
      onPointerMove={move}
      onPointerUp={(e) => {
        if (e.pointerId === drag.current?.id) {
          move(e);
          finish(e.currentTarget, true);
        }
      }}
      onPointerCancel={(e) => finish(e.currentTarget, false)}
      onLostPointerCapture={(e) => finish(e.currentTarget, false)}
      onDoubleClick={() => onCommit()}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 12;
        if (e.key === "Escape" && drag.current) finish(e.currentTarget, false);
        else if (e.key === "ArrowLeft" || e.key === "ArrowRight")
          onCommit(
            clamp(
              value + (e.key === "ArrowRight" ? 1 : -1) * direction * step,
              min,
              max,
            ),
          );
        else if (e.key === "Home") onCommit(min);
        else if (e.key === "End") onCommit(max);
        else if (e.key === "Enter") onCommit();
        else return;
        e.preventDefault();
      }}
    />
  );
}

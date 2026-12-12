import { useEffect, useRef, useState } from "react";
import { ChevronUp, TextCursorInput } from "lucide-react";
import {
  DEFAULT_OUTPUT_TOKENS,
  MIN_OUTPUT_TOKENS,
  MAX_OUTPUT_TOKENS,
  isOutputLimit,
} from "../outputLimit";

const preference = "studio.maxOutputTokens";
export function useOutputLimit() {
  const [value, setValue] = useState(() => {
    try {
      const stored = Number(localStorage.getItem(preference));
      if (isOutputLimit(stored)) return stored;
    } catch {
      /* The current session still works without storage. */
    }
    return DEFAULT_OUTPUT_TOKENS;
  });
  return [
    value,
    (next: number) => {
      if (!isOutputLimit(next)) return;
      setValue(next);
      try {
        localStorage.setItem(preference, String(next));
      } catch {
        /* Session only. */
      }
    },
  ] as const;
}

const compact = (n: number) =>
  n % 1000 === 0 ? n / 1000 + "K" : n.toLocaleString("en-US");

export function OutputLimitPicker({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (n: number) => void;
  disabled: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const [left, setLeft] = useState(0);
  const valid = isOutputLimit(Number(draft));
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const align = () => {
      const bounds = wrap.current?.getBoundingClientRect();
      if (bounds) setLeft(Math.max(10 - bounds.left, bounds.width - 226));
    };
    align();
    window.addEventListener("resize", align);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      window.removeEventListener("resize", align);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  return (
    <div
      className="budget-wrap"
      ref={wrap}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="budget-button"
        disabled={disabled}
        title="Max output tokens per model call"
        aria-label={"Output limit " + compact(value)}
        aria-expanded={open}
        onClick={() => {
          setDraft(String(value));
          setOpen(!open);
        }}
      >
        <TextCursorInput size={15} />
        {compact(value)}
        <ChevronUp size={12} />
      </button>
      {open && !disabled && (
        <div
          className="budget-pop"
          style={{
            left,
            right: "auto",
            width: "min(226px, calc(100vw - 20px))",
          }}
        >
          <label htmlFor="output-limit">Output limit per call</label>
          <div className="budget-step">
            <input
              id="output-limit"
              type="number"
              step="1"
              min={MIN_OUTPUT_TOKENS}
              max={MAX_OUTPUT_TOKENS}
              value={draft}
              aria-invalid={!valid}
              aria-describedby="token-note"
              onChange={(event) => {
                const next = event.currentTarget.value;
                setDraft(next);
                if (isOutputLimit(Number(next))) onChange(Number(next));
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (valid) close();
                }
              }}
            />
          </div>
          <div className="budget-presets">
            {[4000, 8000, 16000, 32000, 64000].map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={value === n}
                onClick={() => {
                  onChange(n);
                  close();
                }}
              >
                {compact(n)}
              </button>
            ))}
          </div>
          <p id="token-note" role={valid ? undefined : "alert"}>
            {valid
              ? "Maximum tokens for each model response. Larger outputs can increase cost and time. Model limits still apply."
              : "Enter 1,024 to 64,000 whole tokens. Current limit is " +
                compact(value) +
                "."}
          </p>
        </div>
      )}
    </div>
  );
}

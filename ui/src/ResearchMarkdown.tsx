import ReactMarkdown from "react-markdown";
import { CircleAlert } from "lucide-react";
import { accessDisclaimer, sourceUrl } from "./canvasReport";
import "./ResearchMarkdown.css";

// Use the bounds of this one parsed link. A disclaimer on another bullet or
// a neighbouring link is not evidence about this URL.
function labelled(text: string, start?: number, end?: number) {
  if (start === undefined || end === undefined) return false;
  const prefix = text.slice(Math.max(0, start - 90), start).split(/\r?\n/).at(-1)!;
  const suffix = text.slice(end, end + 70).split(/\r?\n/)[0];
  const label = text.slice(start, end).match(/^\[([^\]]*)\]/)?.[1] ?? "";
  const before = accessDisclaimer.exec(prefix);
  const after = accessDisclaimer.exec(suffix);
  return accessDisclaimer.test(label) ||
    (before && /^[*_:：)\s\-–—]*$/.test(prefix.slice(before.index + before[0].length))) ||
    (after && /^[*_:(（\s\-–—]*$/.test(suffix.slice(0, after.index)));
}

type Props = {
  text: string;
  recorded?: ReadonlySet<string>;
  allowMail?: boolean;
};

export function ResearchMarkdown({ text, recorded, allowMail }: Props) {
  return (
    <ReactMarkdown
      components={{
        img: () => null,
        a: ({ href, children, node }) => {
          const url = href && sourceUrl(href);
          if (!url && !(allowMail && /^mailto:/i.test(href ?? "")))
            return <>{children}</>;
          const pos = node?.position;
          const explicit = url && labelled(text, pos?.start.offset, pos?.end.offset);
          const missing = url && recorded && !recorded.has(url);
          const reason = explicit
            ? "The report says this source was not accessed. Check the original."
            : missing
              ? "This URL is missing from the run’s recorded search sources. Access is unconfirmed."
              : undefined;
          return (
            <a href={href} target="_blank" rel="noopener noreferrer"
              className={reason ? "citation-caution" : undefined} title={reason}>
              {reason && <CircleAlert size={14} aria-hidden="true" />}
              {children}
              {missing && !explicit && <small>No source record</small>}
            </a>
          );
        },
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

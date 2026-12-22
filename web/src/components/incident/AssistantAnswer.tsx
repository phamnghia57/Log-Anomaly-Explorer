import { Children, memo, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import { ChevronDown, ExternalLink, Search } from "lucide-react";
import { Link, useInRouterContext } from "react-router-dom";
import { Popover } from "radix-ui";
import { CopyValue } from "@/components/CopyValue";
import { getJaegerTraceUrl, type IncidentEpisode } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

function assistantLink(url: string): string | undefined {
  try {
    const link = new URL(url);
    if (link.protocol === "http:" || link.protocol === "https:") return link.href;
  } catch {
    return undefined;
  }
}

export function ReferenceChip({ value, label }: { value: string; label: string }) {
  const short = value.includes("/") ? value.split("/").at(-1)
    : value.length > 14 ? `${value.slice(0, 6)}…${value.slice(-5)}` : value;
  const isTraceId = /^[a-fA-F0-9]{32}$/.test(value);
  const inRouter = useInRouterContext();
  const searchHref = isTraceId ? `/search?trace_id=${encodeURIComponent(value)}` : null;
  const jaegerUrl = isTraceId ? getJaegerTraceUrl(value) : null;
  return (
    <Popover.Root>
      <Popover.Trigger type="button" title={value} aria-label={`Xem ${label} ${short}`}
        className="inline-flex max-w-full items-center gap-1 rounded-md border bg-muted/60 px-1.5 align-middle font-mono text-xs font-normal hover:bg-accent">
        <span className="truncate">{short}</span><ChevronDown className="size-3 shrink-0" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content sideOffset={5} collisionPadding={12} aria-label={label}
          className="z-50 w-72 max-w-[calc(100vw-2rem)] space-y-2 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-lg">
          <p className="font-medium">{label}</p>
          <p className="font-mono text-xs break-all select-all">{value}</p>
          <CopyValue value={value} label={label} />
          {searchHref && (
            <div className="flex flex-wrap items-center gap-3 border-t pt-2 text-xs">
              {inRouter ? (
                <Link to={searchHref} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                  <Search className="size-3" />Tìm log theo trace
                </Link>
              ) : (
                <a href={searchHref} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                  <Search className="size-3" />Tìm log theo trace
                </a>
              )}
              {jaegerUrl && (
                <a href={jaegerUrl} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                  <ExternalLink className="size-3" />Mở trên Jaeger
                </a>
              )}
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const instant = /\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d| UTC(?![+-]))\b/;
const clock = /\b\d\d:\d\d(?::\d\d(?:\.\d+)?)?\b/;
const separator = /\s*(?:→|–|-)\s*/;
const utcSuffix = / UTC\b(?![+-])/;
const clockRange = new RegExp(`(${clock.source})(?:${separator.source}(${clock.source}))?(${utcSuffix.source})?`);
const utcWindow = new RegExp(`${clock.source}${separator.source}${clock.source}${utcSuffix.source}`);
const identifier = /\b(?:[a-fA-F0-9]{32}|[a-fA-F0-9]{16})(?::\d+)?\b/;
const path = /(?<![\w.:/-])(?:\/[\w.-]+)+\/[\w.-]+\.\w+(?::\d+)?/;
const references = new RegExp(`(${instant.source})|${clockRange.source}|(${identifier.source})|(${path.source})`, "g");

type EvidenceWindow = Pick<IncidentEpisode, "window_from" | "window_to">;

// Older answers can cite a UTC range followed by fractional log times with no date.
// Only use the episode's date when it covers a single UTC day and contains the time.
function localClock(clockText: string, episode?: EvidenceWindow) {
  if (!episode) return;
  const start = Date.parse(episode.window_from);
  const end = Date.parse(episode.window_to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return;
  const date = new Date(start).toISOString().slice(0, 10);
  if (!new Date(end).toISOString().startsWith(date)) return;
  const utc = `${date}T${clockText}Z`;
  const time = Date.parse(utc);
  const precision = clockText.length === 5 ? 60_000 : 1000;
  if (!Number.isFinite(time) || time + precision <= start || time > end) return;
  const local = formatDateTime(utc);
  const label = clockText.length === 5 ? local.slice(0, -3) : local;
  return label.startsWith(formatDateTime(episode.window_from).slice(0, 10)) ? label.slice(11) : label;
}

function formatText(text: string, episode: EvidenceWindow | undefined, utcContext: boolean) {
  const result: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(references)) {
    const [raw, iso, from, to, utc, id, file] = match;
    let token: ReactNode;
    if (iso) {
      const date = iso.replace(" UTC", "Z").replace(" ", "T");
      if (!Number.isFinite(Date.parse(date))) continue;
      token = <time key={match.index} title={raw} dateTime={date} className="tabular-nums">{formatDateTime(date)}</time>;
    } else if (from) {
      if (!utc && (!utcContext || !from.includes(".") || /^\s*(?:UTC|GMT|[+-]\d)/.test(text.slice(match.index + raw.length)))) continue;
      const start = localClock(from, episode);
      const end = to && localClock(to, episode);
      if (!start || (to && !end)) continue;
      token = <span key={match.index} className="tabular-nums" title={raw}>{start}{end && ` – ${end}`}</span>;
    } else {
      token = <ReferenceChip key={match.index} value={raw} label={file ? "đường dẫn" : id.includes(":") ? "ID đợt" : "ID"} />;
    }
    result.push(text.slice(offset, match.index), token);
    offset = match.index + raw.length;
  }
  return offset ? [...result, text.slice(offset)] : text;
}

export const AssistantAnswer = memo(function AssistantAnswer({ content, episode }: {
  content: string; episode?: EvidenceWindow;
}) {
  const [original, setOriginal] = useState(false);
  const utcContext = utcWindow.test(content);
  const format = (children: ReactNode) => Children.map(children, child =>
    typeof child === "string" ? formatText(child, episode, utcContext) : child);
  return (
    <div className="space-y-2 [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_code]:font-mono [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:text-xs [&_pre]:whitespace-pre-wrap [&_ul]:list-disc [&_ul]:pl-5">
      {original ? <pre>{content}</pre> : (
        <Markdown skipHtml disallowedElements={["img"]} urlTransform={assistantLink} components={{
          p: ({ children }) => <p>{format(children)}</p>,
          li: ({ children }) => <li>{format(children)}</li>,
          strong: ({ children }) => <strong>{format(children)}</strong>,
          code: ({ children, className }) => typeof children === "string" && !children.includes("\n")
            ? <code className="rounded bg-muted px-1 py-0.5 text-[0.9em]">{format(children)}</code>
            : <code className={className}>{children}</code>,
        }}>
          {content}
        </Markdown>
      )}
      <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => setOriginal(!original)}>
        {original ? "Xem bản dễ đọc" : "Xem bản gốc"}
      </button>
    </div>
  );
});

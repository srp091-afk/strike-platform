"use client";

import type { ReactNode } from "react";

/**
 * Безопасный рендер Markdown для тёмных стеклянных пузырей текстового демо (без innerHTML):
 * абзацы, переносы строк, списки (`-`, `*`, `•`, `1.`), **жирный**, *курсив*, `код`,
 * ссылки `[текст](https://...)` и обычные `http(s)://...` URL.
 */

const INLINE_RE =
  /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*\n]+?\*\*|`[^`\n]+`|\*[^*\s][^*\n]*?\*|https?:\/\/[^\s<]+)/g;
const BULLET_RE = /^\s*[-*•]\s+(.*)$/;
const ORDERED_RE = /^\s*(\d+)[.)]\s+(.*)$/;

function renderInline(text: string, keyPrefix: string, accentColor: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let idx = 0;

  for (const match of text.matchAll(INLINE_RE)) {
    const token = match[0];
    const at = match.index ?? 0;
    if (at > last) nodes.push(text.slice(last, at));
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
      if (linkMatch) {
        const [, label, href] = linkMatch;
        nodes.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "#ffffff", textDecorationColor: `${accentColor}CC` }}
            className="font-medium underline decoration-2 underline-offset-2 transition-opacity hover:opacity-80"
          >
            {label}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith("**")) {
      nodes.push(
        <strong key={key} className="font-semibold text-white">
          {renderInline(token.slice(2, -2), key, accentColor)}
        </strong>,
      );
    } else if (token.startsWith("`")) {
      nodes.push(
        <code
          key={key}
          className="rounded-md border border-white/10 bg-white/[0.08] px-1.5 py-0.5 font-mono text-[0.86em] text-zinc-100"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("*")) {
      nodes.push(
        <em key={key} className="italic text-zinc-100">
          {renderInline(token.slice(1, -1), key, accentColor)}
        </em>,
      );
    } else {
      const url = token.replace(/[.,;:!?)]+$/, "");
      nodes.push(
        <a
          key={key}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: "#ffffff", textDecorationColor: `${accentColor}CC` }}
          className="break-all underline decoration-2 underline-offset-2 transition-opacity hover:opacity-80"
        >
          {url}
        </a>,
      );
      if (url.length < token.length) {
        nodes.push(token.slice(url.length));
      }
    }

    last = at + token.length;
  }

  if (last < text.length) {
    nodes.push(text.slice(last));
  }
  return nodes;
}

export function TextDemoMarkdown({
  text,
  accentColor = "#D91E48",
  showCursor = false,
}: {
  text: string;
  accentColor?: string;
  showCursor?: boolean;
}) {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;

  const cursorNode = showCursor ? (
    <span
      aria-hidden
      className="ml-0.5 inline-block h-[1.05em] w-[2px] animate-pulse rounded-full align-[-0.15em]"
      style={{
        backgroundColor: accentColor,
        boxShadow: `0 0 8px ${accentColor}`,
      }}
    />
  ) : null;

  function flushParagraph(isLast: boolean) {
    if (paragraph.length === 0) return;
    const key = `p${blocks.length}`;
    const lastLineIdx = paragraph.length - 1;
    blocks.push(
      <p key={key} className="leading-[1.62] text-zinc-100/95">
        {paragraph.map((line, i) => (
          <span key={i}>
            {i > 0 ? <br /> : null}
            {renderInline(line, `${key}-${i}`, accentColor)}
            {isLast && i === lastLineIdx ? cursorNode : null}
          </span>
        ))}
      </p>,
    );
    paragraph = [];
  }

  function flushList(isLast: boolean) {
    if (!list) return;
    const key = `l${blocks.length}`;
    const lastIdx = list.items.length - 1;
    const items = list.items.map((item, i) => (
      <li key={i} className="leading-[1.58] text-zinc-100/95">
        {renderInline(item, `${key}-${i}`, accentColor)}
        {isLast && i === lastIdx ? cursorNode : null}
      </li>
    ));
    blocks.push(
      list.ordered ? (
        <ol key={key} start={list.start} className="list-decimal space-y-1.5 pl-5 marker:text-zinc-400">
          {items}
        </ol>
      ) : (
        <ul key={key} className="list-disc space-y-1.5 pl-5 marker:text-zinc-400">
          {items}
        </ul>
      ),
    );
    list = null;
  }

  for (const line of lines) {
    const bullet = BULLET_RE.exec(line);
    const ordered = bullet ? null : ORDERED_RE.exec(line);

    if (bullet || ordered) {
      flushParagraph(false);
      const isOrdered = Boolean(ordered);
      if (list && list.ordered !== isOrdered) flushList(false);
      if (!list) {
        list = {
          ordered: isOrdered,
          start: ordered ? Number(ordered[1]) : 1,
          items: [],
        };
      }
      list.items.push((bullet ?? ordered)![bullet ? 1 : 2]!);
    } else if (!line.trim()) {
      flushParagraph(false);
      flushList(false);
    } else {
      flushList(false);
      paragraph.push(line);
    }
  }

  flushParagraph(true);
  flushList(true);

  if (blocks.length === 0) {
    return cursorNode ? <div className="min-h-[1.5em] text-sm">{cursorNode}</div> : null;
  }

  return <div className="grid gap-2.5 break-words text-[14.5px] sm:text-[15px]">{blocks}</div>;
}

"use client";

import Link from "next/link";
import type { ReactNode } from "react";

function renderInline(text: string, onNavigate?: () => void): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    if (match[2] && match[3]) {
      const label = match[2];
      const href = match[3];
      if (href.startsWith("/")) {
        nodes.push(
          <Link
            key={`lnk-${key++}`}
            href={href}
            onClick={onNavigate}
            className="font-medium text-[#cf0234] underline decoration-[#cf0234]/35 underline-offset-2 transition-colors hover:text-[#a30128] hover:decoration-[#cf0234]"
          >
            <span>{label}</span>
          </Link>,
        );
      } else if (/^https?:\/\//i.test(href)) {
        nodes.push(
          <a
            key={`ext-${key++}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#cf0234] underline decoration-[#cf0234]/35 underline-offset-2 transition-colors hover:text-[#a30128]"
          >
            <span>{label}</span>
          </a>,
        );
      } else {
        nodes.push(label);
      }
    } else if (match[4]) {
      nodes.push(
        <strong key={`b-${key++}`} className="font-semibold text-[#111113]">
          {match[4]}
        </strong>,
      );
    } else if (match[5]) {
      nodes.push(
        <code
          key={`c-${key++}`}
          className="rounded border border-[#e4e4e7] bg-[#f4f4f5] px-1.5 py-0.5 font-mono text-[12px] text-[#18181b]"
        >
          {match[5]}
        </code>,
      );
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

/**
 * Минималистичный безопасный рендерер ответов STRIKE Concierge (абзацы, списки, **bold**, `code`, внутренние ссылки).
 */
export function SupportMarkdown({
  content,
  onNavigate,
}: {
  content: string;
  onNavigate?: () => void;
}) {
  const blocks = content
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  return (
    <div className="space-y-2.5 text-[13.5px] leading-[1.6] text-[#27272a]">
      {blocks.map((block, index) => {
        const lines = block.split("\n").map((line) => line.trimEnd());
        const isBulletList = lines.every((line) => /^[-*•]\s+/.test(line.trim()));
        const isOrderedList = lines.every((line) => /^\d+[.)]\s+/.test(line.trim()));

        if (isBulletList) {
          return (
            <ul key={index} className="space-y-1.5 pl-4">
              {lines.map((line, liIdx) => (
                <li key={liIdx} className="list-disc marker:text-[#a1a1aa]">
                  <span>{renderInline(line.trim().replace(/^[-*•]\s+/, ""), onNavigate)}</span>
                </li>
              ))}
            </ul>
          );
        }

        if (isOrderedList) {
          return (
            <ol key={index} className="space-y-1.5 pl-4">
              {lines.map((line, liIdx) => (
                <li key={liIdx} className="list-decimal marker:text-[#71717a]">
                  <span>{renderInline(line.trim().replace(/^\d+[.)]\s+/, ""), onNavigate)}</span>
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={index} className="whitespace-pre-wrap">
            {lines.map((line, lineIdx) => (
              <span key={lineIdx}>
                {lineIdx > 0 ? <br /> : null}
                {renderInline(line, onNavigate)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

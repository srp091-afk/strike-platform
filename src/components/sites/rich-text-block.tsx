"use client";

import { Fragment } from "react";
import { Check } from "lucide-react";

import type { ThemePreset } from "@/lib/sites/quiz-schema";
import { parseRichText, type RichTextInlineSegment } from "@/lib/sites/rich-text";

export function richStrongColor(preset: ThemePreset): string {
  if (preset === "dark_premium") return "#FFFFFF";
  if (preset === "editorial_warm") return "#1C1917";
  return "#09090B";
}

export function RichInlineText({
  segments,
  strongColor,
}: {
  segments: RichTextInlineSegment[];
  strongColor?: string;
}) {
  return (
    <>
      {segments.map((segment, index) =>
        segment.type === "bold" ? (
          <strong
            key={index}
            className="font-semibold"
            style={strongColor ? { color: strongColor } : undefined}
          >
            {segment.text}
          </strong>
        ) : (
          <Fragment key={index}>{segment.text}</Fragment>
        ),
      )}
    </>
  );
}

export function RichTextBlock({
  text,
  preset,
  accentColor,
  align = "left",
  className = "",
}: {
  text: string;
  preset: ThemePreset;
  accentColor: string;
  align?: "left" | "center";
  className?: string;
}) {
  const blocks = parseRichText(text);
  if (blocks.length === 0) return null;

  const strongColor = richStrongColor(preset);

  return (
    <div
      className={`min-w-0 max-w-full space-y-2.5 ${align === "center" ? "text-center" : "text-start"} ${className}`}
    >
      {blocks.map((block, blockIndex) => {
        if (block.type === "list") {
          return (
            <ul
              key={blockIndex}
              className={`${align === "center" ? "mx-auto w-fit max-w-full" : "w-full"} space-y-1.5 text-start`}
            >
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex} className="flex min-w-0 items-start gap-2">
                  <Check
                    size={15}
                    strokeWidth={2.4}
                    className="mt-[0.25em] shrink-0"
                    style={{ color: accentColor }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 break-words">
                    <RichInlineText segments={item} strongColor={strongColor} />
                  </span>
                </li>
              ))}
            </ul>
          );
        }

        return (
          <p key={blockIndex} className="min-w-0 break-words">
            {block.lines.map((line, lineIndex) => (
              <Fragment key={lineIndex}>
                {lineIndex > 0 ? <br /> : null}
                <RichInlineText segments={line} strongColor={strongColor} />
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

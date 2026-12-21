export type RichTextInlineSegment =
  | { type: "text"; text: string }
  | { type: "bold"; text: string };

export type RichTextBlock =
  | { type: "paragraph"; lines: RichTextInlineSegment[][] }
  | { type: "list"; items: RichTextInlineSegment[][] };

const LIST_ITEM_PATTERN = /^[ \t]*[-•*✓✔][ \t]+(.*)$/;

function pushText(segments: RichTextInlineSegment[], value: string) {
  if (!value) return;
  const last = segments[segments.length - 1];
  if (last && last.type === "text") {
    last.text += value;
  } else {
    segments.push({ type: "text", text: value });
  }
}

/**
 * Безопасно разбирает инлайн-выделение `**жирным**` без интерпретации HTML.
 * Одиночные `*`, пустые `****`, пробельные `**  **` и незакрытые `**` остаются обычным текстом.
 */
export function parseInlineSegments(input: string): RichTextInlineSegment[] {
  const segments: RichTextInlineSegment[] = [];
  if (!input) return segments;

  let cursor = 0;
  while (cursor < input.length) {
    const open = input.indexOf("**", cursor);
    if (open === -1) {
      pushText(segments, input.slice(cursor));
      break;
    }

    const close = input.indexOf("**", open + 2);
    if (close === -1) {
      pushText(segments, input.slice(cursor));
      break;
    }

    const inner = input.slice(open + 2, close);
    if (inner.trim().length === 0) {
      pushText(segments, input.slice(cursor, close + 2));
      cursor = close + 2;
      continue;
    }

    if (open > cursor) {
      pushText(segments, input.slice(cursor, open));
    }
    segments.push({ type: "bold", text: inner });
    cursor = close + 2;
  }

  return segments;
}

/**
 * Разбирает многострочный текст в безопасную структуру блоков (`paragraph` | `list`)
 * и инлайн-сегментов (`text` | `bold`). Сырой HTML не парсится.
 */
export function parseRichText(input: string): RichTextBlock[] {
  const normalized = input.replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return [];

  const blocks: RichTextBlock[] = [];
  let paragraphLines: RichTextInlineSegment[][] = [];
  let listItems: RichTextInlineSegment[][] = [];

  const flushParagraph = () => {
    if (paragraphLines.length > 0) {
      blocks.push({ type: "paragraph", lines: paragraphLines });
      paragraphLines = [];
    }
  };

  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ type: "list", items: listItems });
      listItems = [];
    }
  };

  for (const rawLine of normalized.split("\n")) {
    if (rawLine.trim() === "") {
      flushParagraph();
      flushList();
      continue;
    }

    const listMatch = LIST_ITEM_PATTERN.exec(rawLine);
    if (listMatch) {
      const content = listMatch[1].trim();
      if (!content) continue;
      flushParagraph();
      listItems.push(parseInlineSegments(content));
      continue;
    }

    flushList();
    paragraphLines.push(parseInlineSegments(rawLine.trim()));
  }

  flushParagraph();
  flushList();

  return blocks;
}

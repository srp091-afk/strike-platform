"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

export type InlineEditableTextProps = {
  value: string;
  onChange?: (next: string) => void;
  editable?: boolean;
  multiline?: boolean;
  submitOnEnter?: boolean;
  placeholder?: string;
  renderDisplay?: (value: string) => ReactNode;
  maxLength?: number;
  as?: "span" | "div";
  inline?: boolean;
  className?: string;
  inputClassName?: string;
  style?: CSSProperties;
  ariaLabel?: string;
};

const INHERIT_TYPOGRAPHY: CSSProperties = {
  font: "inherit",
  color: "inherit",
  letterSpacing: "inherit",
  lineHeight: "inherit",
  textAlign: "inherit",
  textTransform: "inherit",
};

/**
 * Переиспользуемый компонент прямого inline-редактирования текста на холсте редактора.
 * При `editable={false}` или отсутствии `onChange` рендерит обычный неинтерактивный текст.
 */
export function InlineEditableText({
  value,
  onChange,
  editable = false,
  multiline = false,
  submitOnEnter = true,
  placeholder = "",
  renderDisplay,
  maxLength,
  as = "span",
  inline = false,
  className = "",
  inputClassName = "",
  style,
  ariaLabel,
}: InlineEditableTextProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const initialRef = useRef(value);
  const cancelledRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) return;
    const node = multiline ? textareaRef.current : inputRef.current;
    if (!node) return;
    node.focus();
    const len = node.value.length;
    try {
      node.setSelectionRange(len, len);
    } catch {
      // Ignore selection errors on unsupported input states.
    }
  }, [editing, multiline]);

  const Tag = as;

  if (!editable || !onChange) {
    return (
      <Tag className={className} style={style}>
        {renderDisplay ? renderDisplay(value) : value}
      </Tag>
    );
  }

  function startEditing(event: MouseEvent | KeyboardEvent) {
    event.preventDefault();
    event.stopPropagation();
    initialRef.current = value;
    cancelledRef.current = false;
    setDraft(value);
    setEditing(true);
  }

  function handleChange(raw: string) {
    const next = typeof maxLength === "number" ? raw.slice(0, maxLength) : raw;
    setDraft(next);
    onChange?.(next);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      cancelledRef.current = true;
      setDraft(initialRef.current);
      onChange?.(initialRef.current);
      setEditing(false);
      return;
    }
    if (event.key === "Enter") {
      if (!multiline) {
        event.preventDefault();
        setEditing(false);
        return;
      }
      if ((submitOnEnter && !event.shiftKey) || event.metaKey || event.ctrlKey) {
        event.preventDefault();
        setEditing(false);
      }
    }
  }

  function handleBlur() {
    setEditing(false);
  }

  if (editing) {
    const sizerText = multiline
      ? draft
        ? draft.endsWith("\n")
          ? `${draft}\u200b`
          : draft
        : placeholder || " "
      : draft || placeholder || " ";

    return (
      <Tag
        className={`quiz-inline-editing ${inline ? "inline-grid align-baseline" : "grid w-full"} min-w-0 max-w-full ${className}`}
        style={style}
        onClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <span
          aria-hidden
          className={`invisible col-start-1 row-start-1 min-w-0 ${
            multiline ? "whitespace-pre-wrap break-words" : "whitespace-pre"
          }`}
        >
          {sizerText}
        </span>
        {multiline ? (
          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            placeholder={placeholder}
            aria-label={ariaLabel || placeholder || "Редактировать текст"}
            onChange={(event) => handleChange(event.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            className={`studio-plain col-start-1 row-start-1 m-0 h-full w-full min-w-0 resize-none overflow-hidden border-0 bg-transparent p-0 outline-none placeholder:text-current placeholder:opacity-45 ${inputClassName}`}
            style={INHERIT_TYPOGRAPHY}
          />
        ) : (
          <input
            ref={inputRef}
            type="text"
            value={draft}
            placeholder={placeholder}
            aria-label={ariaLabel || placeholder || "Редактировать текст"}
            onChange={(event) => handleChange(event.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            className={`studio-plain col-start-1 row-start-1 m-0 h-full w-full min-w-0 border-0 bg-transparent p-0 outline-none placeholder:text-current placeholder:opacity-45 ${inputClassName}`}
            style={INHERIT_TYPOGRAPHY}
          />
        )}
      </Tag>
    );
  }

  const isEmpty = !value.trim();

  return (
    <Tag
      role="button"
      tabIndex={0}
      title="Нажмите, чтобы редактировать"
      aria-label={ariaLabel}
      onClick={startEditing}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          startEditing(event);
        }
      }}
      className={`quiz-inline-editable ${isEmpty && placeholder ? "quiz-inline-editable-empty" : ""} ${
        inline ? "inline-block" : "block"
      } max-w-full ${className}`}
      style={style}
    >
      {isEmpty && placeholder ? (
        <span className="italic opacity-45">{placeholder}</span>
      ) : renderDisplay ? (
        renderDisplay(value)
      ) : (
        value
      )}
    </Tag>
  );
}

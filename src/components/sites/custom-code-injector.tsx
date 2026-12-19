"use client";

import { useEffect } from "react";

import {
  hashCustomCode,
  type CustomHtmlNode,
  type CustomScriptNode,
} from "@/lib/sites/custom-code";

type CustomCodeState = {
  activeKeys: Set<string>;
  pendingCleanup: Map<string, number>;
  extraNodes: Map<string, ChildNode[]>;
};

type WindowWithCustomCode = Window & {
  __strikeCustomCodeState?: CustomCodeState;
};

function getCustomCodeState(): CustomCodeState {
  const win = window as WindowWithCustomCode;
  if (!win.__strikeCustomCodeState) {
    win.__strikeCustomCodeState = {
      activeKeys: new Set<string>(),
      pendingCleanup: new Map<string, number>(),
      extraNodes: new Map<string, ChildNode[]>(),
    };
  }
  return win.__strikeCustomCodeState;
}

function buildExecutableScript(attrs: Record<string, string>, src: string | undefined, content: string, markerKey: string): HTMLScriptElement {
  const el = document.createElement("script");
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "src" || key === "data-strike-custom-code") continue;
    try {
      el.setAttribute(key, value);
    } catch {
      // Игнорируем некорректные имена атрибутов из пользовательского кода.
    }
  }
  el.setAttribute("data-strike-custom-code", markerKey);

  if (src) {
    el.src = src;
    if (!("async" in attrs)) {
      el.async = false;
    }
  } else if (content) {
    el.textContent = content;
  }

  return el;
}

function appendHtmlBlock(
  target: HTMLElement,
  html: string,
  markerKey: string,
  trackedNodes: ChildNode[],
) {
  const template = document.createElement("template");
  template.innerHTML = html;

  const nodes = Array.from(template.content.childNodes);
  for (const node of nodes) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      if (element.tagName.toLowerCase() === "script") {
        const attrs: Record<string, string> = {};
        for (const attr of Array.from(element.attributes)) {
          attrs[attr.name.toLowerCase()] = attr.value;
        }
        const scriptEl = buildExecutableScript(attrs, attrs.src || undefined, element.textContent ?? "", markerKey);
        target.appendChild(scriptEl);
        trackedNodes.push(scriptEl);
        continue;
      }

      // Если внутри HTML-блока есть вложенные <script>, заменяем их на исполняемые узлы.
      const nestedScripts = Array.from(element.querySelectorAll("script"));
      for (const nested of nestedScripts) {
        const attrs: Record<string, string> = {};
        for (const attr of Array.from(nested.attributes)) {
          attrs[attr.name.toLowerCase()] = attr.value;
        }
        const replacement = buildExecutableScript(attrs, attrs.src || undefined, nested.textContent ?? "", markerKey);
        nested.parentNode?.replaceChild(replacement, nested);
      }

      element.setAttribute("data-strike-custom-code", markerKey);
      target.appendChild(element);
      trackedNodes.push(element);
    } else if (node.textContent && node.textContent.trim().length > 0) {
      target.appendChild(node);
      trackedNodes.push(node);
    }
  }
}

export function CustomCodeInjector({
  siteId,
  position,
  scripts,
  htmlBlocks,
}: {
  siteId: string;
  position: "head" | "footer";
  scripts: CustomScriptNode[];
  htmlBlocks?: CustomHtmlNode[];
}) {
  const hasHtml = Boolean(htmlBlocks && htmlBlocks.length > 0);
  const payloadKey = JSON.stringify({ scripts, htmlBlocks: htmlBlocks ?? [] });
  const markerKey = `${position}:${siteId}:${hashCustomCode(payloadKey)}`;

  useEffect(() => {
    if (scripts.length === 0 && !hasHtml) return;

    const state = getCustomCodeState();
    const pending = state.pendingCleanup.get(markerKey);
    if (pending !== undefined) {
      window.clearTimeout(pending);
      state.pendingCleanup.delete(markerKey);
    }

    if (!state.activeKeys.has(markerKey)) {
      const target = position === "head" ? document.head : document.body;
      const trackedNodes: ChildNode[] = [];

      if (position === "footer" && htmlBlocks && htmlBlocks.length > 0) {
        for (const block of htmlBlocks) {
          try {
            appendHtmlBlock(target, block.html, markerKey, trackedNodes);
          } catch (error) {
            console.error("[strike-custom-code] html block error:", error);
          }
        }
      }

      for (const script of scripts) {
        try {
          const el = buildExecutableScript(script.attrs, script.src, script.content, markerKey);
          target.appendChild(el);
          trackedNodes.push(el);
        } catch (error) {
          console.error("[strike-custom-code] script error:", error);
        }
      }

      state.extraNodes.set(markerKey, trackedNodes);
      state.activeKeys.add(markerKey);
    }

    return () => {
      const timer = window.setTimeout(() => {
        const currentState = getCustomCodeState();
        const nodes = currentState.extraNodes.get(markerKey) ?? [];
        for (const node of nodes) {
          node.parentNode?.removeChild(node);
        }
        for (const el of Array.from(document.querySelectorAll(`[data-strike-custom-code="${CSS.escape(markerKey)}"]`))) {
          el.parentNode?.removeChild(el);
        }
        currentState.extraNodes.delete(markerKey);
        currentState.activeKeys.delete(markerKey);
        currentState.pendingCleanup.delete(markerKey);
      }, 0);
      state.pendingCleanup.set(markerKey, timer);
    };
    // payloadKey детерминированно отражает содержимое scripts и htmlBlocks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markerKey, position, hasHtml, payloadKey]);

  return null;
}

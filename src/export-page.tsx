import { reportPage } from "./board-pages.tsx";
import type { BoardEntry } from "./board.ts";
import type { DiagramAssets } from "./diagram-view.tsx";

export function svgDataUrl(svg: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

const inlinePolicy =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";

function decodeAttr(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
}

function stripTags(value: string): string {
  return value.replace(/<[^<>]*>/g, "");
}

function withoutHref(open: string): string {
  return open.replace(/\shref="[^"]*"/, "");
}

function spanFor(open: string, inner: string, href: string): string {
  const text = stripTags(inner);
  const suffix = /^https?:\/\//.test(href) && !text.includes(decodeAttr(href)) ? " (" + decodeAttr(href) + ")" : "";
  return "<span" + withoutHref(open) + ">" + inner + suffix + "</span>";
}

function neutralizeOnce(page: string): { readonly page: string; readonly changed: boolean } {
  const pattern = /<a(\s[^<>]*)>((?:(?!<\/?a[\s>])[\s\S])*)<\/a>/g;
  let changed = false;
  const next = page.replace(pattern, (match, open: string, inner: string) => {
    const href = /href="([^"]*)"/.exec(open)?.[1];
    if (href === undefined || href.startsWith("#")) return match;
    changed = true;
    return spanFor(open, inner, href);
  });
  return { page: next, changed };
}

function neutralizeAnchors(page: string): string {
  let current = page;
  for (let round = 0; round < 4; round += 1) {
    const { page: next, changed } = neutralizeOnce(current);
    current = next;
    if (!changed) return current;
  }
  return current;
}

export function renderExportHtml(
  entry: BoardEntry,
  css: string,
  assets: DiagramAssets,
): string {
  const live = reportPage(entry, assets);
  const styled = live.replace(
    /<link[^>]*href="\/board\.css"[^>]*>/,
    () => "<style>" + css + "</style>",
  );
  const headed = styled.replace("<head>", '<head><meta http-equiv="Content-Security-Policy" content="' + inlinePolicy + '"/>');
  return "<!doctype html>" + neutralizeAnchors(headed);
}

function tagViolations(tag: string): string[] {
  const found: string[] = [];
  if (/^<\/?script[\s>]/i.test(tag)) found.push("Inline scripts are not allowed");
  if (/^<form[\s>]/i.test(tag)) found.push("Forms are not allowed");
  if (/\son[a-z]+\s*=/i.test(tag)) found.push("Event handler attributes are not allowed");
  if (/^<link[^>]*href=/i.test(tag)) found.push("Linked files are not allowed");
  const attr = /\s(?:href|src|srcset|action|formaction|poster|data|xlink:href)="([^"]*)"/gi;
  for (let match = attr.exec(tag); match !== null; match = attr.exec(tag)) {
    const value = match[1] ?? "";
    if (value.startsWith("#")) continue;
    if (value.startsWith("data:image/")) continue;
    found.push("External references are not allowed: " + value);
  }
  const style = /\sstyle="([^"]*)"/i.exec(tag)?.[1] ?? "";
  if (/url\(\s*["']?(?!#|data:image\/)/i.test(style)) found.push("External style references are not allowed");
  return found;
}

function styleViolations(page: string): string[] {
  const found: string[] = [];
  for (const block of page.match(/<style[^>]*>([\s\S]*?)<\/style>/gi) ?? []) {
    if (/url\(\s*["']?(?!#|data:image\/)/i.test(block)) found.push("External style references are not allowed");
  }
  return found;
}

export function checkExportHtml(page: string): readonly string[] {
  if (!page.includes('http-equiv="Content-Security-Policy"')) {
    return ["A content security policy is required"];
  }
  if (!page.includes("default-src 'none'")) return ["The content security policy must forbid scripts and network loads"];
  const tags = page.match(/<[^>]+>/g) ?? [];
  return [...tags.flatMap(tagViolations), ...styleViolations(page)].slice(0, 20);
}

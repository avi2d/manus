import { reportPage } from "./board-pages.tsx";
import type { BoardEntry } from "./board.ts";
import type { DiagramAssets } from "./diagram-view.tsx";
import type { SentNote } from "./notes.ts";

export function svgDataUrl(svg: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

const inlinePolicy =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";

function stripTags(value: string): string {
  return value.replace(/<[^<>]*>/g, "");
}

function withoutHref(open: string): string {
  return open.replace(/\shref="[^"]*"/, "");
}

function spanFor(open: string, inner: string, escapedHref: string): string {
  const suffix = /^https?:\/\//.test(escapedHref) && !stripTags(inner).includes(escapedHref) ? " (" + escapedHref + ")" : "";
  return "<span" + withoutHref(open) + ">" + inner + suffix + "</span>";
}

const sceneDataUrl = /^data:application\/json;base64,[A-Za-z0-9+/]+={0,2}$/;

function isSceneDownload(name: string, attributes: Attributes): boolean {
  const links = attributes.filter(([key]) => key === "href");
  return name === "a" && links.length === 1 && sceneDataUrl.test(links[0]?.[1] ?? "") &&
    attributes.some(([key, value]) => key === "download" && /^[a-z0-9_.-]+\.excalidraw$/i.test(value));
}

function neutralizeAnchors(page: string): string {
  const pattern = /<a(\s[^<>]*)>((?:(?!<\/?a[\s>])[\s\S])*)<\/a>/g;
  return page.replace(pattern, (match, open: string, inner: string) => {
    const escapedHref = /href="([^"]*)"/.exec(open)?.[1];
    if (escapedHref === undefined || escapedHref.startsWith("#") || isSceneDownload("a", attributesOf("<a" + open))) return match;
    return spanFor(open, inner, escapedHref);
  });
}

export function renderExportHtml(
  entry: BoardEntry,
  css: string,
  assets: DiagramAssets,
  sent: readonly SentNote[] = [],
): string {
  const live = reportPage(entry, assets, sent.length ? { notes: { drafts: [], sent }, controls: false } : undefined);
  const styled = live.replace(
    /<link[^>]*href="\/board\.css"[^>]*>/,
    () => "<style>" + css + "</style>",
  );
  const headed = styled.replace("<head>", '<head><meta http-equiv="Content-Security-Policy" content="' + inlinePolicy + '"/>');
  return "<!doctype html>" + neutralizeAnchors(headed);
}

const referenceAttributes = new Set(["href", "src", "srcset", "action", "formaction", "poster", "data", "xlink:href"]);

function attributesOf(tag: string): ReadonlyArray<readonly [string, string]> {
  const afterName = tag.replace(/^<\/?[^\s/>]*/, "");
  const pattern = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  return [...afterName.matchAll(pattern)].map((match) =>
    [(match[1] ?? "").toLowerCase(), match[2] ?? match[3] ?? match[4] ?? ""] as const);
}

type Attributes = ReturnType<typeof attributesOf>;

function elementViolations(name: string, attributes: Attributes): string[] {
  const found: string[] = [];
  if (name === "script") found.push("Inline scripts are not allowed");
  if (name === "form") found.push("Forms are not allowed");
  if (name === "link" && attributes.some(([key]) => key === "href")) found.push("Linked files are not allowed");
  if (name === "meta" && attributes.some(([key, value]) => key === "http-equiv" && value.toLowerCase() === "refresh")) {
    found.push("Page redirects are not allowed");
  }
  return found;
}

function attributeViolation([key, value]: readonly [string, string]): string | undefined {
  if (/^on[a-z]/.test(key)) return "Event handler attributes are not allowed";
  if (referenceAttributes.has(key) && !value.startsWith("#") && !value.startsWith("data:image/")) {
    return "External references are not allowed: " + value;
  }
  if (key === "style" && /url\(\s*["']?(?!#|data:image\/)/i.test(value)) return "External style references are not allowed";
  return undefined;
}

function tagViolations(tag: string): string[] {
  const name = /^<\/?([a-z][^\s/>]*)/i.exec(tag)?.[1]?.toLowerCase();
  if (name === undefined) return [];
  const attributes = attributesOf(tag);
  const scene = isSceneDownload(name, attributes);
  const attributeFound = attributes.filter(([key]) => !scene || key !== "href")
    .map(attributeViolation).filter((message) => message !== undefined);
  return [...elementViolations(name, attributes), ...attributeFound];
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

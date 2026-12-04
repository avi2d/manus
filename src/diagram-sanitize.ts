type Attr = readonly [name: string, value: string];
type SvgNode = { readonly text: string } | { readonly tag: string; readonly attrs: Attr[]; readonly children: SvgNode[] };
type Frame = { readonly tag: string; readonly attrs: Attr[]; readonly children: SvgNode[] };
type Builder = { readonly roots: SvgNode[]; readonly stack: Frame[] };

function namedEntity(body: string): string | undefined {
  const word = body.toLowerCase();
  if (word === "amp") return "&";
  if (word === "lt") return "<";
  if (word === "gt") return ">";
  if (word === "quot") return String.fromCharCode(34);
  if (word === "apos" || body === "#39") return String.fromCharCode(39);
  return undefined;
}

function decodeEntities(value: string): string {
  return value.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);/g, (entity, body: string) => {
    const named = namedEntity(body);
    if (named !== undefined) return named;
    const hex = body.startsWith("#x") || body.startsWith("#X");
    const digits = hex ? body.slice(2) : body.startsWith("#") ? body.slice(1) : "";
    if (digits === "") return entity;
    if (hex ? !/^[0-9a-fA-F]+$/.test(digits) : !/^[0-9]+$/.test(digits)) return entity;
    const point = Number.parseInt(digits, hex ? 16 : 10);
    if (point <= 0 || point > 0x10ffff) return entity;
    return String.fromCodePoint(point);
  });
}

function encodeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\]\]>/g, "]]&gt;");
}

function encodeAttr(value: string): string {
  return encodeText(value).replace(/"/g, "&quot;");
}

const attrPattern = /^([^\s=/"\x27<>\x60]+)(?:\s*=\s*("([^"]*)"|\x27([^\x27]*)\x27|([^\s>]+)))?/;

function readTag(source: string, start: number):
  | { readonly name: string; readonly attrs: Array<[string, string]>; readonly selfClosed: boolean; readonly end: number }
  | undefined {
  let index = start + 1;
  const head = /^([A-Za-z][^\s=/>]*)/.exec(source.slice(index));
  if (!head?.[1]) return undefined;
  const name = head[1];
  index += head[0].length;
  const attrs: Array<[string, string]> = [];
  for (;;) {
    const gap = /^\s*/.exec(source.slice(index));
    index += gap?.[0].length ?? 0;
    if (source.startsWith("/>", index)) return { name, attrs, selfClosed: true, end: index + 2 };
    if (source[index] === ">") return { name, attrs, selfClosed: false, end: index + 1 };
    if (index >= source.length) return undefined;
    const attr = attrPattern.exec(source.slice(index));
    if (!attr?.[1]) return undefined;
    attrs.push([attr[1], decodeEntities(attr[3] ?? attr[4] ?? attr[5] ?? "")]);
    index += attr[0].length;
  }
}

function appendNode(builder: Builder, node: SvgNode): void {
  const parent = builder.stack.at(-1);
  if (parent) parent.children.push(node);
  else builder.roots.push(node);
}

function closeFrame(builder: Builder, name: string): void {
  const wanted = name.toLowerCase();
  for (;;) {
    const frame = builder.stack.pop();
    if (frame === undefined) return;
    if (frame.tag.toLowerCase() === wanted) {
      appendNode(builder, { tag: frame.tag, attrs: frame.attrs, children: frame.children });
      return;
    }
  }
}

function looksLikeText(source: string, at: number): boolean {
  return !/[a-zA-Z/!?]/.test(source[at + 1] ?? "");
}

function skipTo(source: string, token: string, from: number): number {
  const end = source.indexOf(token, from);
  return end < 0 ? source.length : end + token.length;
}

function consumeClose(builder: Builder, source: string, index: number): number {
  const close = /^<\/\s*([A-Za-z][^\s>]*)[^>]*>/.exec(source.slice(index));
  if (close?.[1]) closeFrame(builder, close[1]);
  return close ? index + close[0].length : index + 2;
}

function consumeMarkup(builder: Builder, source: string, index: number): number {
  if (source.startsWith("<!--", index)) return skipTo(source, "-->", index + 4);
  if (source.startsWith("<![CDATA[", index)) {
    const end = source.indexOf("]]>", index + 9);
    appendNode(builder, { text: end < 0 ? source.slice(index + 9) : source.slice(index + 9, end) });
    return end < 0 ? source.length : end + 3;
  }
  if (source.startsWith("<!", index)) return skipTo(source, ">", index + 2);
  if (source.startsWith("<?", index)) return skipTo(source, "?>", index + 2);
  if (source.startsWith("</", index)) return consumeClose(builder, source, index);
  const tag = readTag(source, index);
  if (!tag) {
    appendNode(builder, { text: "<" });
    return index + 1;
  }
  if (tag.selfClosed) appendNode(builder, { tag: tag.name, attrs: tag.attrs, children: [] });
  else builder.stack.push({ tag: tag.name, attrs: tag.attrs, children: [] });
  return tag.end;
}

function parseSvg(source: string): SvgNode[] {
  const builder: Builder = { roots: [], stack: [] };
  let index = 0;
  while (index < source.length) {
    const next = source.indexOf("<", index);
    if (next < 0) {
      appendNode(builder, { text: decodeEntities(source.slice(index)) });
      break;
    }
    if (next > index && looksLikeText(source, next)) {
      appendNode(builder, { text: decodeEntities(source.slice(index, next + 1)) });
      index = next + 1;
      continue;
    }
    if (next > index) appendNode(builder, { text: decodeEntities(source.slice(index, next)) });
    index = consumeMarkup(builder, source, next);
  }
  while (builder.stack.length > 0) {
    const frame = builder.stack.pop();
    if (frame) appendNode(builder, { tag: frame.tag, attrs: frame.attrs, children: frame.children });
  }
  return builder.roots;
}
const localUrl = /url\(\s*(["\x27]?)#[\w.:-]+\1\s*\)/gi;
const cssFunction = /([a-z-]*)\s*\(/gi;
const cssFunctions = new Set([
  "rgb", "rgba", "hsl", "hsla", "calc", "var", "drop-shadow", "translate", "translatex",
  "translatey", "rotate", "scale", "cubic-bezier", "steps",
]);
const keyframeSelector = /^\s*(?:from|to|\d+(?:\.\d+)?%)(?:\s*,\s*(?:from|to|\d+(?:\.\d+)?%))*\s*$/i;

const dropElements = new Set([
  "script", "iframe", "object", "embed", "link", "meta", "base", "form",
  "audio", "video", "source", "track", "foreignobject", "use", "cursor",
  "font", "color-profile", "missing-glyph",
]);

const keepElements = new Map([
  "svg", "g", "defs", "desc", "title", "symbol", "marker", "pattern", "clipPath",
  "mask", "filter", "linearGradient", "radialGradient", "stop", "rect", "circle",
  "ellipse", "line", "polyline", "polygon", "path", "text", "tspan", "textPath",
  "image", "a", "style", "switch", "view", "metadata",
].map((name) => [name.toLowerCase(), name]));

const keepAttributes = new Set([
  "id", "class", "href", "xlink:href", "d", "points", "x", "y", "x1", "y1", "x2", "y2",
  "cx", "cy", "r", "rx", "ry", "width", "height", "viewBox", "preserveAspectRatio",
  "transform", "gradientTransform", "rotate", "translate", "scale", "fill", "stroke",
  "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset",
  "stroke-miterlimit", "stroke-opacity", "fill-opacity", "opacity", "font-family",
  "font-size", "font-weight", "font-style", "text-anchor", "text-decoration", "letter-spacing",
  "word-spacing", "dominant-baseline", "alignment-baseline", "marker-start", "marker-mid",
  "marker-end", "refX", "refY", "markerWidth", "markerHeight", "markerUnits", "orient",
  "dx", "dy", "fill-rule", "clip-rule", "offset", "stop-color", "stop-opacity", "gradientUnits",
  "spreadMethod", "clip-path", "mask", "filter", "style", "role", "lang",
  "direction", "unicode-bidi", "writing-mode", "glyph-orientation-vertical",
  "glyph-orientation-horizontal", "kerning", "textLength", "lengthAdjust", "pathLength",
  "xmlns", "xmlns:xlink", "version", "baseProfile", "contentScriptType", "contentStyleType",
]);

const transformArities = new Map<string, readonly number[]>([
  ["matrix", [6]], ["translate", [1, 2]], ["scale", [1, 2]], ["rotate", [1, 3]], ["skewX", [1]], ["skewY", [1]],
]);
const transformNumber = /^[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$/;
const transformPart = /^([a-zA-Z]+)\(([^)]*)\)$/;

function isLocalRef(value: string): boolean {
  return /^#[^\s"\x27<>\x60]+$/.test(value.trim());
}

function isInlinePng(value: string): boolean {
  return /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value.trim());
}

function isSafeCssValue(value: string): boolean {
  if (value.includes("\\")) return false;
  const rest = value.replace(localUrl, "");
  return [...rest.matchAll(cssFunction)].every(([, name = ""]) => cssFunctions.has(name.toLowerCase()));
}

function scrubDeclarations(block: string): string {
  const kept: string[] = [];
  for (const part of block.split(";")) {
    const declaration = part.trim();
    if (declaration === "") continue;
    const colon = declaration.indexOf(":");
    if (colon < 0 || colon > 60) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (!/^[a-z-]+$/.test(property)) continue;
    if (value === "" || value.length > 500 || !isSafeCssValue(value)) continue;
    kept.push(property + ": " + value);
  }
  return kept.join("; ");
}

function readBalanced(text: string, open: number): number {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === "{") depth += 1;
    if (text[at] === "}") {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  return -1;
}

type Scrubbed = { readonly end: number; readonly rule?: string };

function scrubAtRule(text: string, start: number): Scrubbed {
  const open = text.indexOf("{", start);
  const semi = text.indexOf(";", start);
  if (open < 0 || (semi >= 0 && semi < open)) return { end: semi < 0 ? text.length : semi + 1 };
  const end = readBalanced(text, open);
  if (end < 0) return { end: text.length };
  const keyframes = /^@keyframes\s+([A-Za-z_][\w-]*)\s*$/.exec(text.slice(start, open).trim());
  if (!keyframes?.[1]) return { end: end + 1 };
  const frames = [...text.slice(open + 1, end).matchAll(/([^{}]*)\{([^{}]*)\}/g)]
    .filter(([, selector = ""]) => keyframeSelector.test(selector))
    .map(([, selector = "", declarations = ""]) => selector.trim() + " { " + scrubDeclarations(declarations) + "; }");
  return { end: end + 1, rule: "@keyframes " + keyframes[1] + " { " + frames.join(" ") + " }" };
}

function scrubQualifiedRule(text: string, start: number): Scrubbed {
  const open = text.indexOf("{", start);
  if (open < 0) return { end: text.length };
  const end = readBalanced(text, open);
  if (end < 0) return { end: text.length };
  const selector = text.slice(start, open).trim();
  if (/[<\x60]|javascript:/i.test(selector)) return { end: end + 1 };
  const declarations = scrubDeclarations(text.slice(open + 1, end));
  if (declarations === "") return { end: end + 1 };
  return { end: end + 1, rule: selector + " { " + declarations + "; }" };
}

function scrubStyleSheet(sheet: string): string {
  const text = sheet.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: string[] = [];
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    if (rest.trim() === "") break;
    const start = index + (rest.length - rest.trimStart().length);
    const parsed = text[start] === "@" ? scrubAtRule(text, start) : scrubQualifiedRule(text, start);
    if (parsed.rule !== undefined) rules.push(parsed.rule);
    index = parsed.end;
  }
  return rules.join("\n");
}

function squashSpaces(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function validTransformPart(part: string): boolean {
  const parsed = transformPart.exec(part);
  if (!parsed) return false;
  const args = (parsed[2] ?? "").trim().split(/\s*,\s*|\s+/);
  return (transformArities.get(parsed[1] ?? "")?.includes(args.length) ?? false) &&
    args.every((arg) => transformNumber.test(arg) && Number.isFinite(Number(arg)));
}

function isSafeTransform(value: string): boolean {
  const parts = value.match(/[a-zA-Z]+\([^()]*\)/g);
  if (!parts || squashSpaces(parts.join(" ")) !== squashSpaces(value)) return false;
  return parts.every(validTransformPart);
}

type AttrStep = { readonly attr?: Attr };

function linkStep(element: string, name: string, value: string): AttrStep | undefined {
  if (name === "href" || name === "xlink:href") {
    if (!(element === "image" ? isInlinePng(value) : isLocalRef(value))) return {};
    return { attr: ["href", value.trim()] };
  }
  if (name === "src" || name === "data" || name === "action" || name === "formaction" || name === "poster") {
    return {};
  }
  return undefined;
}

function styledStep(name: string, value: string): AttrStep {
  const declarations = scrubDeclarations(value);
  if (declarations === "") return {};
  return { attr: [name, declarations] };
}

function specialStep(name: string, value: string): AttrStep | undefined {
  if (name === "style") return styledStep(name, value);
  if (name === "transform" || name === "gradientTransform") {
    if (!isSafeTransform(value)) return {};
    return { attr: [name, value] };
  }
  return undefined;
}

function plainStep(name: string, value: string): AttrStep | undefined {
  if (name.toLowerCase().startsWith("aria-")) return { attr: [name.toLowerCase(), value] };
  if (!keepAttributes.has(name) || !isSafeCssValue(value)) return undefined;
  return { attr: [name, value] };
}

function sanitizeAttrs(element: string, attrs: readonly Attr[]): Attr[] {
  const kept: Attr[] = [];
  for (const [name, value] of attrs) {
    if (name === "xmlns" || name.toLowerCase().startsWith("on")) continue;
    const step = linkStep(element, name, value) ?? specialStep(name, value) ?? plainStep(name, value);
    if (step?.attr !== undefined) kept.push(step.attr);
  }
  return kept;
}

function sanitizeNode(node: SvgNode): SvgNode[] {
  if (!("tag" in node)) return [{ text: node.text }];
  const lowered = node.tag.includes(":") ? "" : node.tag.toLowerCase();
  if (lowered === "" || dropElements.has(lowered)) return [];
  const children = node.children.flatMap(sanitizeNode);
  const name = keepElements.get(lowered);
  if (name === undefined || name === "a") return children;
  if (name === "style") {
    const sheet = scrubStyleSheet(children.map((child) => ("text" in child ? child.text : "")).join(""));
    return sheet === "" ? [] : [{ tag: name, attrs: [], children: [{ text: sheet }] }];
  }
  const attrs = sanitizeAttrs(name, node.attrs);
  if (name === "image" && !attrs.some(([attr]) => attr === "href")) return [];
  return [{ tag: name, attrs, children }];
}

function serialize(node: SvgNode): string {
  if (!("tag" in node)) return encodeText(node.text);
  const attrs = node.attrs.map(([name, value]) => " " + name + "=\"" + encodeAttr(value) + "\"").join("");
  if (node.children.length === 0) return "<" + node.tag + attrs + "/>";
  return "<" + node.tag + attrs + ">" + node.children.map(serialize).join("") + "</" + node.tag + ">";
}

function viewBoxWidth(attrs: readonly Attr[]): string | undefined {
  const parts = attrs.find(([name]) => name === "viewBox")?.[1].trim().split(/[\s,]+/);
  const width = parts?.[2] === undefined ? Number.NaN : Number(parts[2]);
  return Number.isFinite(width) && width > 0 ? String(width) : undefined;
}

export function sanitizeSvg(source: string): string {
  const nodes = parseSvg(source).flatMap(sanitizeNode);
  const figures = nodes.filter((node): node is Extract<SvgNode, { tag: string }> => "tag" in node);
  if (figures.length === 1 && figures[0]?.tag === "svg") {
    const figure = figures[0];
    const natural = viewBoxWidth(figure.attrs);
    const attrs = figure.attrs.filter(([name]) => name !== "xmlns" && (name !== "width" || natural === undefined));
    if (natural !== undefined) attrs.push(["width", natural]);
    return serialize({ tag: "svg", attrs: [["xmlns", "http://www.w3.org/2000/svg"], ...attrs], children: figure.children });
  }
  return serialize({
    tag: "svg",
    attrs: [["xmlns", "http://www.w3.org/2000/svg"], ["role", "img"]],
    children: nodes,
  });
}

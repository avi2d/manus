import { Effect, Result, Schema } from "effect";
import { sanitizeSvg } from "./diagram-sanitize.ts";
import { decodeExcalidraw, type ExcalidrawScene } from "./excalidraw-scene.ts";

export class ExcalidrawRenderError extends Schema.TaggedError<ExcalidrawRenderError>()("ExcalidrawRenderError", {
  message: Schema.String,
}) {}

const fontSubsets = [
  ["latin", "U+20-7e,U+a0-a3,U+a5-a6,U+a8-ab,U+ad-b1,U+b4,U+b6-b8,U+ba-ff,U+131,U+152-153,U+2bc,U+2c6,U+2da,U+2dc,U+304,U+308,U+2013-2014,U+2018-201a,U+201c-201e,U+2020,U+2022,U+2024-2026,U+2030,U+2039-203a,U+20ac,U+2122,U+2212"],
  ["latin-extended", "U+100-130,U+132-137,U+139-149,U+14c-151,U+154-17e,U+192,U+1fc-1ff,U+218-21b,U+237,U+1e80-1e85,U+1ef2-1ef3,U+2113"],
  ["cyrillic", "U+400-45f,U+490-491,U+2116"],
  ["greek", "U+37e,U+384-38a,U+38c,U+38e-393,U+395-3a1,U+3a3-3a8,U+3aa-3cf,U+3d7"],
  ["marks", "U+2c7,U+2d8-2d9,U+2db,U+2dd,U+302,U+306-307,U+30a-30c,U+326-328,U+212e,U+2211,U+fb01-fb02"],
  ["cyrillic-extended", "U+462-463,U+472-475,U+4d8-4d9,U+4e2-4e3,U+4e6-4e9,U+4ee-4ef"],
  ["combining", "U+300-301,U+303"],
] as const;

type FontSubset = typeof fontSubsets[number];
const fontFaces = new Map<FontSubset[0], Promise<string>>();

function loadFontFace([name, ranges]: FontSubset): Promise<string> {
  const kept = fontFaces.get(name);
  if (kept) return kept;
  const face = Bun.file(new URL(`./assets/excalifont/${name}.woff2`, import.meta.url)).arrayBuffer()
    .then((bytes) => `@font-face{font-family:Excalifont;src:url(data:font/woff2;base64,${Buffer.from(bytes).toString("base64")}) format("woff2");unicode-range:${ranges}}`);
  fontFaces.set(name, face);
  return face;
}

function hasGlyph(text: string, ranges: string): boolean {
  const limits = ranges.split(",").map((range) => {
    const [start = "", end = start] = range.slice(2).split("-");
    return [parseInt(start, 16), parseInt(end, 16)] as const;
  });
  return Array.from(text).some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return limits.some(([start, end]) => code >= start && code <= end);
  });
}

export function cleanExcalidrawSvg(svg: string): Effect.Effect<string, ExcalidrawRenderError> {
  const clean = sanitizeSvg(svg);
  const text = [...clean.matchAll(/<text\b[^>]*>([^<]*)<\/text>/gu)].map(([, label]) => label).join("");
  const usedFonts = fontSubsets.filter(([, ranges]) => hasGlyph(text, ranges));
  if (!usedFonts.length) return Effect.succeed(clean);
  return Effect.tryPromise({
    try: () => Promise.all(usedFonts.map(loadFontFace)).then((faces) =>
      clean.replace(/^<svg[^>]*>/u, (tag) => tag + "<style>" + faces.join("") + "</style>")),
    catch: () => new ExcalidrawRenderError({ message: "Cannot load the bundled Excalifont files." }),
  });
}

function colorChannels(color: string): number[] {
  const hex = color.slice(1);
  const full = hex.length === 3 ? hex.charAt(0).repeat(2) + hex.charAt(1).repeat(2) + hex.charAt(2).repeat(2) : hex;
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16));
}

function isDark(channels: readonly number[]): boolean {
  const linear = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return (linear[0] ?? 0) * 0.2126 + (linear[1] ?? 0) * 0.7152 + (linear[2] ?? 0) * 0.0722 < 0.18;
}

function lightTint(channels: readonly number[]): string {
  return "#" + channels.map((channel) => Math.round(channel + (255 - channel) * 0.8).toString(16).padStart(2, "0")).join("");
}

export function normalizeExcalidrawElements(scene: ExcalidrawScene): ReadonlyArray<ExcalidrawScene["elements"][number]> {
  return scene.elements.map((element) => {
    if (element.type !== "rectangle" && element.type !== "ellipse" && element.type !== "diamond") return element;
    if (element.fillStyle !== "hachure" && element.fillStyle !== "cross-hatch") return element;
    if (element.backgroundColor === "transparent") return element;
    const binding = element.boundElements?.find((bound) => bound.type === "text");
    const label = scene.elements.find((candidate) => candidate.id === binding?.id);
    if (label?.type !== "text" || !isDark(colorChannels(label.strokeColor))) return element;
    const channels = colorChannels(element.backgroundColor);
    return isDark(channels) ? { ...element, fillStyle: "solid", backgroundColor: lightTint(channels) } : element;
  });
}

function exportExcalidrawPicture(scene: ExcalidrawScene): Promise<string> {
  return Promise.all([import("@excalidraw/utils"), import("jsdom")]).then(([{ exportScene }, { JSDOM }]) => {
    const { window } = new JSDOM("");
    return exportScene({
      type: "svg",
      data: { elements: normalizeExcalidrawElements(scene) },
      config: {
        canvasBackgroundColor: scene.appState?.viewBackgroundColor ?? "#ffffff",
        embedScene: false,
        renderEmbeddables: false,
        skipInliningFonts: true,
        environment: { document: window.document, loadFonts: () => Promise.resolve() },
      },
    }).then((picture) => picture.outerHTML.replaceAll("&nbsp;", "&#160;")).finally(() => window.close());
  });
}

export const renderExcalidraw = Effect.fnUntraced(function*(source: string) {
  const scene = decodeExcalidraw(source);
  if (Result.isFailure(scene)) return yield* new ExcalidrawRenderError({ message: scene.failure });
  const svg = yield* Effect.tryPromise({
    try: () => exportExcalidrawPicture(scene.success),
    catch: () => new ExcalidrawRenderError({ message: "Cannot draw this .excalidraw scene." }),
  });
  return yield* cleanExcalidrawSvg(svg);
});

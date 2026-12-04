import { Console, Effect, FileSystem, Path, Result, Schema } from "effect";
import type { Mermaid } from "mermaid";
import mermaidPackage from "mermaid/package.json";
import type { Report } from "./board.ts";
import { bodyDiagrams } from "./body-parts.ts";
import { charWidth, cssEscape, measureShape, type Shape } from "./diagram-dom.ts";
import { sanitizeSvg } from "./diagram-sanitize.ts";
import { cleanExcalidrawSvg, renderExcalidraw, type ExcalidrawRenderError } from "./excalidraw-svg.ts";
import type { DiagramNotation } from "./schema.ts";
import packageJson from "../package.json";

export class DiagramStoreError extends Schema.TaggedError<DiagramStoreError>()("DiagramStoreError", {
  message: Schema.String,
}) {}

export class DiagramRenderError extends Schema.TaggedError<DiagramRenderError>()("DiagramRenderError", {
  diagram: Schema.String,
  message: Schema.String,
}) {}

const rendererVersions = {
  mermaid: "mermaid " + mermaidPackage.version + ", manus 5",
  excalidraw: "excalidraw " + packageJson.dependencies["@excalidraw/utils"] + ", Excalifont 1.000, manus 1",
} satisfies Record<DiagramNotation, string>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

let renderApi: Pick<Mermaid, "render"> | undefined;
let renderIds = 0;

const loadConverter = Effect.fnUntraced(function*() {
  if (renderApi !== undefined) return renderApi;
  const { JSDOM } = yield* Effect.tryPromise({
    try: () => import("jsdom"),
    catch: () => new DiagramRenderError({ diagram: "", message: "Cannot load the diagram converter" }),
  });
  yield* Effect.sync(() => {
    const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const globals: Record<string, unknown> = isRecord(globalThis) ? globalThis : {};
    const provided: Record<string, unknown> = isRecord(dom.window) ? dom.window : {};
    for (const key of ["window", "document", "navigator", "screen", "Element", "HTMLElement", "SVGElement", "Node", "DOMParser", "XMLSerializer", "getComputedStyle", "requestAnimationFrame", "MutationObserver"]) {
      if (globals[key] === undefined) globals[key] = provided[key];
    }
    if (globals["CSS"] === undefined) globals["CSS"] = { escape: cssEscape };
    const svgPrototype = dom.window.SVGElement.prototype;
    if (!("getBBox" in svgPrototype)) {
      Object.defineProperty(svgPrototype, "getBBox", {
        value: function (this: Shape) {
          return measureShape(this);
        },
        configurable: true,
        writable: true,
      });
    }
    const elementPrototype = dom.window.Element.prototype;
    if (!("getComputedTextLength" in elementPrototype)) {
      Object.defineProperty(elementPrototype, "getComputedTextLength", {
        value: function (this: { textContent?: string | null }) {
          return (this.textContent ?? "").length * charWidth;
        },
        configurable: true,
        writable: true,
      });
    }
  });
  const mermaid = yield* Effect.tryPromise({
    try: () => import("mermaid").then((module) => module.default),
    catch: () => new DiagramRenderError({ diagram: "", message: "Cannot load the diagram converter" }),
  });
  yield* Effect.try({
    try: () => {
      mermaid.initialize({
        startOnLoad: false,
        look: "handDrawn",
        theme: "base",
        securityLevel: "strict",
        htmlLabels: false,
        flowchart: { htmlLabels: false },
        class: { htmlLabels: false },
        gantt: { useWidth: 1200 },
      });
    },
    catch: () => new DiagramRenderError({ diagram: "", message: "Cannot start the diagram converter" }),
  });
  renderApi = { render: mermaid.render.bind(mermaid) };
  return renderApi;
});

function renderMessage(cause: unknown): string {
  const message = cause !== null && typeof cause === "object" && "message" in cause ? String(cause.message) : String(cause);
  const first = message.split("\n")[0] ?? "";
  return first.length > 200 ? first.slice(0, 200) + "\u2026" : first;
}

export const renderDiagram = Effect.fnUntraced(function*(diagram: string, source: string) {
  const converter = yield* loadConverter();
  renderIds += 1;
  const id = "manus-diagram-" + renderIds;
  const result = yield* Effect.tryPromise({
    try: () => converter.render(id, source),
    catch: (cause) => new DiagramRenderError({ diagram, message: renderMessage(cause) || "The diagram source did not parse" }),
  });
  return sanitizeSvg(result.svg);
});

export function diagramHash(source: string, notation: DiagramNotation = "mermaid"): string {
  return new Bun.CryptoHasher("sha256").update(rendererVersions[notation] + "\n" + source).digest("hex").slice(0, 16);
}

function reportStem(file: string): string {
  return file.replace(/\.(?:json|html)$/, "");
}

export function diagramFileName(file: string, diagramKey: string, source: string, notation: DiagramNotation = "mermaid"): string {
  return reportStem(file) + ".diagram." + diagramKey + "." + diagramHash(source, notation) + ".svg";
}

const diagramFilePattern = /\.diagram\..+\.[0-9a-f]{16}\.svg$/;

type ReportDiagram = { readonly key: string; readonly source: string; readonly notation: DiagramNotation };

export function reportDiagrams(report: Report): readonly ReportDiagram[] {
  if (report.type === "brief") return bodyDiagrams(report.body).map(({ key, node: { source, notation } }) => ({ key, source, notation }));
  return report.diagrams.map(({ diagramId, source, notation }) => ({ key: diagramId, source, notation }));
}

export type DiagramFile = { readonly file: string; readonly report: Report };

function staleDiagramFiles(listing: readonly string[], documents: ReadonlyArray<DiagramFile>): string[] {
  const expected = new Set(documents.flatMap(({ file, report }) =>
    reportDiagrams(report).map(({ key, source, notation }) => diagramFileName(file, key, source, notation))));
  const owners = documents.map(({ file }) => reportStem(file) + ".diagram.");
  const reportOwners = listing.filter((name) => reportStem(name) !== name).map((name) => reportStem(name) + ".diagram.");
  return listing.filter((name) => diagramFilePattern.test(name) && !expected.has(name) &&
    (owners.some((owner) => name.startsWith(owner)) || !reportOwners.some((owner) => name.startsWith(owner))));
}
export type DiagramFailure = { readonly file: string; readonly diagramId: string; readonly message: string };
type EnsuredDiagram = { readonly file: string; readonly svg: string };
export type ReportDiagrams = {
  readonly images: Map<string, EnsuredDiagram>;
  readonly errors: Map<string, string>;
};
export type EnsuredDiagrams = {
  readonly reports: ReadonlyMap<string, ReportDiagrams>;
  readonly failures: ReadonlyArray<DiagramFailure>;
  readonly rendered: number;
  readonly skipped: number;
};

export function sceneFileName(report: Pick<Report, "reportId" | "version">, key: string): string {
  return `${report.reportId}-v${report.version}-${key}.excalidraw`;
}

export const diagramReportKey = (report: Pick<Report, "reportId" | "version">): string =>
  report.reportId + "@" + report.version;

export const ensureDiagrams = Effect.fnUntraced(function*(
  { directory, documents }: { readonly directory: string; readonly documents: ReadonlyArray<DiagramFile> },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const listing = yield* fs.readDirectory(directory).pipe(
    Effect.mapError((cause) => new DiagramStoreError({ message: "Cannot list " + directory + ": " + String(cause) })),
  );
  const readSvg = (name: string) =>
    fs.readFileString(path.join(directory, name)).pipe(
      Effect.mapError((cause) => new DiagramStoreError({ message: "Cannot read " + name + ": " + String(cause) })),
    );
  const writeSvg = (name: string, svg: string) =>
    fs.writeFileString(path.join(directory, name), svg).pipe(
      Effect.mapError((cause) => new DiagramStoreError({ message: "Cannot write " + name + ": " + String(cause) })),
    );
  const dropSvg = (name: string) =>
    fs.remove(path.join(directory, name)).pipe(
      Effect.catch((cause) => Console.error("Cannot remove " + name + ": " + String(cause))),
    );
  const draw = ({ key, source, notation }: ReportDiagram) => notation === "mermaid"
    ? renderDiagram(key, source)
    : renderExcalidraw(source);
  const present = new Set(listing);
  const reports = new Map<string, ReportDiagrams>();
  const failures: DiagramFailure[] = [];
  let rendered = 0;
  let skipped = 0;
  const ensureOne = Effect.fnUntraced(function*(file: string, diagram: ReportDiagram, into: ReportDiagrams) {
    const { key, source, notation } = diagram;
    const name = diagramFileName(file, key, source, notation);
    const fromCache = present.has(name);
    const cached = fromCache ? yield* readSvg(name) : undefined;
    const picture: Effect.Effect<string, DiagramRenderError | ExcalidrawRenderError> = cached === undefined ? draw(diagram) : notation === "excalidraw"
      ? cleanExcalidrawSvg(cached)
      : Effect.succeed(sanitizeSvg(cached));
    const outcome = yield* Effect.result(picture);
    if (Result.isFailure(outcome)) {
      const { message } = outcome.failure;
      failures.push({ file, diagramId: key, message });
      into.errors.set(key, message);
      return;
    }
    if (fromCache) skipped += 1;
    else {
      yield* writeSvg(name, outcome.success);
      rendered += 1;
    }
    into.images.set(key, { file: name, svg: outcome.success });
  });
  for (const { file, report } of documents) {
    const drawn: ReportDiagrams = { images: new Map(), errors: new Map() };
    for (const diagram of reportDiagrams(report)) yield* ensureOne(file, diagram, drawn);
    reports.set(diagramReportKey(report), drawn);
  }
  yield* Effect.forEach(staleDiagramFiles(listing, documents), dropSvg, { discard: true });
  return { reports, rendered, skipped, failures };
});

import { Console, Effect, FileSystem, Path, Schema } from "effect";
import type { Mermaid } from "mermaid";
import mermaidPackage from "mermaid/package.json";
import type { Report } from "./board.ts";
import { bodyDiagrams } from "./body-parts.ts";
import { charWidth, cssEscape, measureShape, type Shape } from "./diagram-dom.ts";
import { sanitizeSvg } from "./diagram-sanitize.ts";

export class DiagramStoreError extends Schema.TaggedError<DiagramStoreError>()("DiagramStoreError", {
  message: Schema.String,
}) {}

export class DiagramRenderError extends Schema.TaggedError<DiagramRenderError>()("DiagramRenderError", {
  diagram: Schema.String,
  message: Schema.String,
}) {}

// Bump the revision when the converter options, the DOM stand-ins or the cleaning change, so older pictures redraw.
const rendererVersion = "mermaid " + mermaidPackage.version + ", manus 4";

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

export function diagramHash(source: string): string {
  return new Bun.CryptoHasher("sha256").update(rendererVersion + "\n" + source).digest("hex").slice(0, 16);
}

function reportStem(file: string): string {
  return file.replace(/\.(?:json|html)$/, "");
}

export function diagramFileName(file: string, diagramKey: string, source: string): string {
  return reportStem(file) + ".diagram." + diagramKey + "." + diagramHash(source) + ".svg";
}

const diagramFilePattern = /\.diagram\..+\.[0-9a-f]{16}\.svg$/;

export function recordDiagramKey(type: Report["type"], id: string): string {
  return type === "brief" ? "record-" + id : id;
}

function reportDiagrams(report: Report): ReadonlyArray<{ readonly key: string; readonly source: string }> {
  const records = (report.diagrams ?? []).map(({ diagramId, source }) => ({
    key: recordDiagramKey(report.type, diagramId), source,
  }));
  if (report.type !== "brief") return records;
  return [...records, ...bodyDiagrams(report.body).map(({ key, node }) => ({ key, source: node.source }))];
}

export type DiagramFile = { readonly file: string; readonly report: Report };

function staleDiagramFiles(listing: readonly string[], documents: ReadonlyArray<DiagramFile>): string[] {
  const expected = new Set(documents.flatMap(({ file, report }) =>
    reportDiagrams(report).map(({ key, source }) => diagramFileName(file, key, source))));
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
  const drawOne = (diagramId: string, source: string) =>
    renderDiagram(diagramId, source).pipe(
      Effect.map((svg) => ({ ok: true as const, svg })),
      Effect.catchTag("DiagramRenderError", (error) => Effect.succeed({ ok: false as const, message: error.message })),
    );
  const present = new Set(listing);
  const reports = new Map<string, ReportDiagrams>();
  const failures: DiagramFailure[] = [];
  let rendered = 0;
  let skipped = 0;
  const ensureOne = Effect.fnUntraced(function*(file: string, key: string, source: string, into: ReportDiagrams) {
    const name = diagramFileName(file, key, source);
    if (present.has(name)) {
      skipped += 1;
      into.images.set(key, { file: name, svg: sanitizeSvg(yield* readSvg(name)) });
      return;
    }
    const outcome = yield* drawOne(key, source);
    if (!outcome.ok) {
      failures.push({ file, diagramId: key, message: outcome.message });
      into.errors.set(key, outcome.message);
      return;
    }
    yield* writeSvg(name, outcome.svg);
    rendered += 1;
    into.images.set(key, { file: name, svg: outcome.svg });
  });
  for (const { file, report } of documents) {
    const drawn: ReportDiagrams = { images: new Map(), errors: new Map() };
    for (const { key, source } of reportDiagrams(report)) yield* ensureOne(file, key, source, drawn);
    reports.set(diagramReportKey(report), drawn);
  }
  yield* Effect.forEach(staleDiagramFiles(listing, documents), dropSvg, { discard: true });
  return { reports, rendered, skipped, failures };
});

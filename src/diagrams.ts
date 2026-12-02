import { Effect, FileSystem, Path, Schema } from "effect";
import type { Mermaid } from "mermaid";
import type { LegacyReport } from "./board.ts";
import { sanitizeSvg } from "./diagram-sanitize.ts";

export class DiagramStoreError extends Schema.TaggedError<DiagramStoreError>()("DiagramStoreError", {
  message: Schema.String,
}) {}

export class DiagramRenderError extends Schema.TaggedError<DiagramRenderError>()("DiagramRenderError", {
  diagram: Schema.String,
  message: Schema.String,
}) {}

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
    for (const key of ["window", "document", "navigator", "Element", "HTMLElement", "SVGElement", "Node", "DOMParser", "XMLSerializer", "getComputedStyle", "requestAnimationFrame", "MutationObserver"]) {
      if (globals[key] === undefined) globals[key] = provided[key];
    }
    const svgPrototype = dom.window.SVGElement.prototype;
    if (!("getBBox" in svgPrototype)) {
      Object.defineProperty(svgPrototype, "getBBox", {
        value: function (this: { textContent?: string | null }) {
          const lines = (this.textContent ?? "").split("\n");
          return { x: 0, y: 0, width: Math.max(10, ...lines.map((line) => line.length * 7)), height: Math.max(14, lines.length * 14) };
        },
        configurable: true,
        writable: true,
      });
    }
    const elementPrototype = dom.window.Element.prototype;
    if (!("getComputedTextLength" in elementPrototype)) {
      Object.defineProperty(elementPrototype, "getComputedTextLength", {
        value: function (this: { textContent?: string | null }) {
          return (this.textContent ?? "").length * 7;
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
        flowchart: { htmlLabels: false },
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

export function sourceHash(source: string): string {
  return new Bun.CryptoHasher("sha256").update(source).digest("hex").slice(0, 16);
}

export function diagramFileName(base: string, diagramId: string, source: string): string {
  return base + ".diagram." + diagramId + "." + sourceHash(source) + ".svg";
}

export type DiagramFile = { readonly file: string; readonly report: LegacyReport };
export type DiagramFailure = { readonly file: string; readonly diagramId: string; readonly message: string };
export type EnsuredDiagram = { readonly file: string; readonly svg: string };
export type ReportDiagrams = {
  readonly images: ReadonlyMap<string, EnsuredDiagram>;
  readonly errors: ReadonlyMap<string, string>;
};
export type EnsuredDiagrams = {
  readonly reports: ReadonlyMap<string, ReportDiagrams>;
  readonly failures: ReadonlyArray<DiagramFailure>;
  readonly rendered: number;
  readonly skipped: number;
};

export const diagramReportKey = (report: Pick<LegacyReport, "reportId" | "version">): string =>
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
      Effect.mapError((cause) => new DiagramStoreError({ message: "Cannot remove " + name + ": " + String(cause) })),
    );
  const drawOne = (diagramId: string, source: string) =>
    renderDiagram(diagramId, source).pipe(
      Effect.map((svg) => ({ ok: true as const, svg })),
      Effect.catchTag("DiagramRenderError", (error) => Effect.succeed({ ok: false as const, message: error.message })),
    );
  const present = new Set(listing);
  const ensureFile = Effect.fnUntraced(function*(file: string, report: LegacyReport) {
    const diagrams = report.diagrams ?? [];
    if (diagrams.length === 0) return;
    const base = file.replace(/\.json$/, "");
    const images = new Map<string, EnsuredDiagram>();
    const errors = new Map<string, string>();
    const expected = new Set<string>();
      for (const diagram of diagrams) {
        const name = diagramFileName(base, diagram.diagramId, diagram.source);
        expected.add(name);
        if (present.has(name)) {
          skipped += 1;
          images.set(diagram.diagramId, { file: name, svg: yield* readSvg(name) });
          continue;
        }
        const outcome = yield* drawOne(diagram.diagramId, diagram.source);
        if (!outcome.ok) {
          const message = outcome.message === "" ? "The diagram source did not parse" : outcome.message;
          failures.push({ file, diagramId: diagram.diagramId, message });
          errors.set(diagram.diagramId, message);
          continue;
        }
        yield* writeSvg(name, outcome.svg);
        rendered += 1;
        images.set(diagram.diagramId, { file: name, svg: outcome.svg });
      }
      for (const name of listing) {
        if (name.startsWith(base + ".diagram.") && name.endsWith(".svg") && !expected.has(name)) {
          yield* dropSvg(name);
        }
      }
    reports.set(diagramReportKey(report), { images, errors });
  });
  const reports = new Map<string, ReportDiagrams>();
  const failures: DiagramFailure[] = [];
  let rendered = 0;
  let skipped = 0;
  for (const { file, report } of documents) {
    yield* ensureFile(file, report);
  }
  return { reports, rendered, skipped, failures };
});

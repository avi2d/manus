import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Path, Schema } from "effect";
import type { BoardEntry } from "./board.ts";
import { diagramReportKey, ensureDiagrams, reportDiagrams, sceneFileName, type EnsuredDiagrams } from "./diagrams.ts";
import type { DiagramAssets } from "./diagram-view.tsx";
import { checkExportHtml, renderExportHtml, svgDataUrl } from "./export-page.tsx";
import { loadNotes, notesFor } from "./notes.ts";
import { isReportFile, loadBoard } from "./serve.ts";
import { buildStyles } from "./styles.ts";

class ExportError extends Schema.TaggedError<ExportError>()("ExportError", {
  message: Schema.String,
}) {}

function currentRevision(board: ReadonlyMap<string, BoardEntry>, reportId: string): BoardEntry | undefined {
  let found: BoardEntry | undefined;
  for (const entry of board.values()) {
    if (entry.report.reportId !== reportId) continue;
    if (found === undefined || entry.report.version > found.report.version) found = entry;
  }
  return found;
}

function diagramAssets(ensured: EnsuredDiagrams | undefined, entry: BoardEntry): DiagramAssets {
  const cached = ensured?.reports.get(diagramReportKey(entry.report));
  const images = new Map<string, string>();
  for (const [key, { svg }] of cached?.images ?? []) images.set(key, svgDataUrl(svg));
  const downloads = new Map(reportDiagrams(entry.report)
    .filter(({ notation }) => notation === "excalidraw")
    .map(({ key, source }) => [key, {
      href: "data:application/json;base64," + Buffer.from(source).toString("base64"),
      file: sceneFileName(entry.report, key),
    }] as const));
  return { images, downloads, errors: cached?.errors ?? new Map<string, string>() };
}

function exportOptions(args: readonly string[]) {
  const outIndex = args.indexOf("--out");
  const out = outIndex < 0 ? undefined : args[outIndex + 1];
  const rest = args.filter((_, index) => index !== outIndex && index !== outIndex + 1);
  const [reportId, directory, extra] = rest;
  if (reportId === undefined || out === undefined || out.startsWith("-") || extra !== undefined) return undefined;
  if (rest.some((arg) => arg.startsWith("-"))) return undefined;
  return { reportId, directory: directory ?? "examples", out };
}

export const runExport = Effect.fnUntraced(function*(args: readonly string[]) {
  const options = exportOptions(args);
  if (!options) {
    yield* Console.error("Usage: manus export <reportId> [dir] --out <file>");
    return 2;
  }
  const program = Effect.gen(function*() {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const target = path.resolve(options.out);
    if (path.dirname(target) === path.resolve(options.directory) && isReportFile(path.basename(target))) {
      return yield* new ExportError({
        message: "The output sits among the reports, where the board reads it as a report: " + options.out +
          ". Write the copy outside " + options.directory + ".",
      });
    }
    const { board, files } = yield* loadBoard(options.directory);
    const entry = currentRevision(board, options.reportId);
    if (!entry) return yield* new ExportError({ message: 'Unknown report "' + options.reportId + '" in ' + options.directory });
    const documents = [...board].flatMap(([url, candidate]) => {
      const file = files.get(url);
      return file === undefined ? [] : [{ file, report: candidate.report }];
    });
    const empty: DiagramAssets = { images: new Map<string, string>(), errors: new Map<string, string>() };
    const assets = yield* ensureDiagrams({ directory: options.directory, documents }).pipe(
      Effect.tap((done) => Effect.forEach(done.failures, (failure) =>
        Console.error(failure.file + ': diagram "' + failure.diagramId + '" did not render: ' + failure.message))),
      Effect.map((done) => diagramAssets(done, entry)),
      Effect.catchTag("DiagramStoreError", (error) => Console.error(error.message).pipe(Effect.map(() => empty))),
    );
    const css = yield* buildStyles;
    const store = yield* loadNotes(options.directory);
    const sent = notesFor(store, entry.report.reportId, entry.report.version).sent;
    const exported = renderExportHtml(entry, css, assets, sent);
    const violations = checkExportHtml(exported);
    if (violations.length > 0) {
      return yield* new ExportError({ message: violations.join("\n") });
    }
    yield* fs.writeFileString(options.out, exported);
    yield* Console.log("Exported " + options.reportId + " version " + entry.report.version + " to " + options.out);
    return 0;
  });
  return yield* program.pipe(
    Effect.provide([BunFileSystem.layer, BunPath.layer]),
    Effect.catch((error) => Console.error("Cannot export report: " + error.message).pipe(Effect.as(1))),
  );
});

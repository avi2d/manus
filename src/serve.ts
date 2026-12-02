import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Path, Result, Schema } from "effect";
import { makeBoard, reportUrl, type BoardEntry } from "./board.ts";
import { boardPage, missingPage, reportPage } from "./board-pages.tsx";
import { briefFormat, decodeBrief } from "./brief.ts";
import { diagramReportKey, ensureDiagrams, reportDiagrams, type DiagramFile, type EnsuredDiagrams } from "./diagrams.ts";
import type { DiagramAssets } from "./diagram-view.tsx";
import { decodeDocumentJson } from "./schema.ts";
import { buildStyles } from "./styles.ts";

class BoardError extends Schema.TaggedError<BoardError>()("BoardError", { message: Schema.String }) {}

export const readDocument = Effect.fnUntraced(function*(name: string, source: string) {
  const format = briefFormat(name);
  if (format) return yield* decodeBrief(source, format);
  return yield* decodeDocumentJson(source);
});

const loadBoard = Effect.fnUntraced(function*(directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* fs.readDirectory(directory);
  const reports = names.filter((name) => briefFormat(name) !== undefined || name.endsWith(".json")).sort();
  const loaded = yield* Effect.forEach(reports, (name) =>
    fs.readFileString(path.join(directory, name)).pipe(
      Effect.flatMap((source) => readDocument(name, source)),
      Effect.map((document) => ({ name, document })),
      Effect.mapError((error) => new BoardError({ message: name + ": " + error.message })),
    ));
  const board = yield* makeBoard(loaded.map(({ document }) => document));
  const files = new Map<string, string>();
  for (const { name, document } of loaded) {
    if (document.type !== "decision") files.set(reportUrl(document), name);
  }
  return { board, files };
});

const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src \u0027none\u0027; img-src \u0027self\u0027; style-src \u0027self\u0027; base-uri \u0027none\u0027; form-action \u0027none\u0027; frame-ancestors \u0027none\u0027",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const svgHeaders = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src \u0027none\u0027; style-src \u0027unsafe-inline\u0027",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function handler(
  board: ReadonlyMap<string, BoardEntry>,
  css: string,
  pictures: ReadonlyMap<string, string>,
  assetsFor: (url: string, entry: BoardEntry) => Promise<DiagramAssets | undefined>,
) {
  const index = "<!doctype html>" + boardPage(board.values());
  return (request: Request): Response | Promise<Response> => {
    const url = new URL(request.url);
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost" && !url.hostname.endsWith(".localhost")) {
      return new Response("Not a local host", { status: 403, headers });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
    }
    const respond = (body: string, status: number, type: string) =>
      new Response(request.method === "HEAD" ? null : body, {
        status,
        headers: { ...headers, "Content-Type": type + "; charset=utf-8" },
      });

    const path = url.pathname;
    if (path === "/board.css") return respond(css, 200, "text/css");
    if (path === "/") return respond(index, 200, "text/html");
    const svg = pictures.get(path);
    if (svg !== undefined) {
      return new Response(request.method === "HEAD" ? null : svg, {
        status: 200,
        headers: { ...svgHeaders, "Content-Type": "image/svg+xml; charset=utf-8" },
      });
    }
    const entry = board.get(path);
    if (!entry) return respond("<!doctype html>" + missingPage(), 404, "text/html");
    return assetsFor(path, entry).then((assets) => respond("<!doctype html>" + reportPage(entry, assets), 200, "text/html"));
  };
}

const portResult = Schema.decodeUnknownResult(
  Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 65535 })),
);

function serveOptions(args: readonly string[]) {
  let directory: string | undefined;
  let port: number | undefined;
  const remaining = args[Symbol.iterator]();
  for (const arg of remaining) {
    if (arg === "--port" && port === undefined) {
      const parsed = portResult(remaining.next().value);
      if (Result.isFailure(parsed)) return;
      port = parsed.success;
    } else {
      if (arg.startsWith("-") || directory !== undefined) return;
      directory = arg;
    }
  }
  return { directory: directory ?? "examples", port: port ?? 3000 };
}

export const serve = Effect.fnUntraced(function*(args: readonly string[]) {
  const options = serveOptions(args);
  if (!options) {
    yield* Console.error("Usage: manus serve [dir] [--port <0-65535>]");
    return 2;
  }
  const program = Effect.gen(function*() {
    const { board, files } = yield* loadBoard(options.directory);
    const pictures = new Map<string, string>();
    const drawn = new Map<string, DiagramAssets>();
    const keep = (ensured: EnsuredDiagrams) => {
      for (const [url, entry] of board) {
        const cached = ensured.reports.get(diagramReportKey(entry.report));
        if (!cached) continue;
        const images = new Map<string, string>();
        for (const [key, { file, svg }] of cached.images) {
          const route = "/diagrams/" + encodeURIComponent(file);
          pictures.set(route, svg);
          images.set(key, route);
        }
        drawn.set(url, { images, errors: cached.errors });
      }
    };
    const draw = (documents: ReadonlyArray<DiagramFile>) =>
      ensureDiagrams({ directory: options.directory, documents }).pipe(
        Effect.tap((ensured) => Effect.forEach(ensured.failures, (failure) =>
          Console.error(failure.file + ": diagram \"" + failure.diagramId + "\" did not render: " + failure.message))),
        Effect.map(keep),
        Effect.catchTag("DiagramStoreError", (error) => Console.error(error.message)),
      );
    const documentOf = (url: string, entry: BoardEntry): DiagramFile[] => {
      const file = files.get(url);
      return file === undefined ? [] : [{ file, report: entry.report }];
    };
    yield* draw([...board].flatMap(([url, entry]) => documentOf(url, entry)));
    const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
    const assetsFor = (url: string, entry: BoardEntry) =>
      Effect.runPromiseWith(context)(Effect.gen(function*() {
        const known = drawn.get(url);
        const missing = reportDiagrams(entry.report).some(({ key }) => !known?.images.has(key) && !known?.errors.has(key));
        if (missing) yield* draw(documentOf(url, entry));
        return drawn.get(url);
      }));
    const css = yield* buildStyles;
    const server = yield* Effect.acquireRelease(
      Effect.try({
        try: () => Bun.serve({ hostname: "127.0.0.1", port: options.port, fetch: handler(board, css, pictures, assetsFor) }),
        catch: (error) => new BoardError({ message: String(error) }),
      }),
      (running) => Effect.promise(() => running.stop(true)),
    );
    yield* Console.log(server.url.href);
    return yield* Effect.never;
  });

  return yield* program.pipe(
    Effect.scoped,
    Effect.provide([BunFileSystem.layer, BunPath.layer]),
    Effect.catch((error) => Console.error("Cannot serve board: " + error.message).pipe(Effect.as(1))),
  );
});

import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Path, Result, Schema } from "effect";
import { makeBoard, reportUrl, type BoardEntry } from "./board.ts";
import {
  createDraft,
  deliverDraft,
  discardDraft,
  loadNotes,
  makeNoteId,
  notesFor,
  saveNotes,
  type NotesFile,
  type NotesForRevision,
} from "./notes.ts";
import { noteKinds, parseTargetInput, type NoteKind } from "./note-targets.ts";
import { boardPage, missingPage, reportPage } from "./board-pages.tsx";
import { briefFormat, decodeBrief } from "./brief.ts";
import { diagramReportKey, ensureDiagrams, type EnsuredDiagrams } from "./diagrams.ts";
import type { DiagramAssets } from "./diagram-view.tsx";
import { decodeDocumentJson } from "./schema.ts";
import { buildStyles } from "./styles.ts";

class BoardError extends Schema.TaggedError<BoardError>()("BoardError", { message: Schema.String }) {}

export const readDocument = Effect.fnUntraced(function*(name: string, source: string) {
  const format = briefFormat(name);
  if (format) return yield* decodeBrief(source, format);
  return yield* decodeDocumentJson(source);
});

export function isReportFile(name: string): boolean {
  return briefFormat(name) !== undefined || name.endsWith(".json");
}

export const loadBoard = Effect.fnUntraced(function*(directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* fs.readDirectory(directory);
  const reports = names.filter(isReportFile).sort();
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
  "Content-Security-Policy": "default-src \u0027none\u0027; img-src \u0027self\u0027; style-src \u0027self\u0027; base-uri \u0027none\u0027; form-action \u0027self\u0027; frame-ancestors \u0027none\u0027",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const svgHeaders = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src \u0027none\u0027; img-src data:; style-src \u0027unsafe-inline\u0027",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function formField(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

function isNoteKind(value: string): value is NoteKind {
  return (noteKinds as readonly string[]).includes(value);
}

function showRevision(
  entry: BoardEntry,
  assets: ReadonlyMap<string, DiagramAssets>,
  notes: NotesForRevision,
  message: string | undefined,
  status: number,
): Response {
  return new Response("<!doctype html>" + reportPage(entry, assets.get(reportUrl(entry.report)), {
    notes,
    controls: true,
    ...(message === undefined ? {} : { message }),
  }), {
    status,
    headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
  });
}

function goRevision(entry: BoardEntry): Response {
  return new Response(null, {
    status: 303,
    headers: { ...headers, Location: reportUrl(entry.report) },
  });
}

const saveDraftNote = Effect.fnUntraced(function* (
  assets: ReadonlyMap<string, DiagramAssets>,
  directory: string,
  entry: BoardEntry,
  store: NotesFile,
  form: FormData,
) {
  const version = entry.report.version;
  const current = notesFor(store, entry.report.reportId, version);
  const kind = formField(form, "kind");
  if (!isNoteKind(kind)) {
    return showRevision(entry, assets, current,
      "Pick a target kind: section, table-row, diagram, or decision.", 400);
  }
  const parsed = parseTargetInput(kind, formField(form, "target"));
  if ("error" in parsed) return showRevision(entry, assets, current, parsed.error, 400);
  const selected = formField(form, "selected").trim() || undefined;
  const created = createDraft(store, entry.report, {
    draftId: makeNoteId("d"),
    idempotencyKey: makeNoteId("k"),
    reportId: entry.report.reportId,
    version,
    target: parsed.target,
    text: formField(form, "text"),
    ...(selected === undefined ? {} : { selectedOptionId: selected }),
    createdAt: new Date().toISOString(),
  });
  if ("error" in created) return showRevision(entry, assets, current, created.error, 400);
  yield* saveNotes(directory, created.store);
  return goRevision(entry);
});

const sendDraftNote = Effect.fnUntraced(function* (
  assets: ReadonlyMap<string, DiagramAssets>,
  directory: string,
  entry: BoardEntry,
  store: NotesFile,
  form: FormData,
) {
  const version = entry.report.version;
  const current = notesFor(store, entry.report.reportId, version);
  const delivered = deliverDraft(store, formField(form, "draft"), formField(form, "key"), new Date().toISOString());
  if ("error" in delivered) return showRevision(entry, assets, current, delivered.error, 400);
  const outcome = yield* Effect.result(saveNotes(directory, delivered.store));
  if (Result.isFailure(outcome)) {
    yield* Console.error(outcome.failure.message);
    return showRevision(entry, assets, current, "Cannot send the note. The draft is kept below.", 500);
  }
  return goRevision(entry);
});

const discardDraftNote = Effect.fnUntraced(function* (
  assets: ReadonlyMap<string, DiagramAssets>,
  directory: string,
  entry: BoardEntry,
  store: NotesFile,
  form: FormData,
) {
  const discarded = discardDraft(store, formField(form, "draft"));
  if ("error" in discarded) {
    const current = notesFor(store, entry.report.reportId, entry.report.version);
    return showRevision(entry, assets, current, discarded.error, 400);
  }
  yield* saveNotes(directory, discarded.store);
  return goRevision(entry);
});

const handleNotePost = Effect.fnUntraced(function* (
  board: ReadonlyMap<string, BoardEntry>,
  assets: ReadonlyMap<string, DiagramAssets>,
  directory: string,
  request: Request,
  path: string,
) {
  const form = yield* Effect.tryPromise({
    try: () => request.formData(),
    catch: () => new BoardError({ message: "Cannot read the posted form." }),
  });
  const version = Number(formField(form, "version"));
  const entry = board.get("/reports/" + formField(form, "report") + "/" + formField(form, "version"));
  if (!entry || !Number.isInteger(version) || entry.report.version !== version) {
    return new Response("<!doctype html>" + missingPage(), {
      status: 404,
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
    });
  }
  const store = yield* loadNotes(directory);
  if (path === "/notes/drafts") return yield* saveDraftNote(assets, directory, entry, store, form);
  if (path === "/notes/sends") return yield* sendDraftNote(assets, directory, entry, store, form);
  if (path === "/notes/discards") return yield* discardDraftNote(assets, directory, entry, store, form);
  return new Response("<!doctype html>" + missingPage(), {
    status: 404,
    headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
  });
});

const handleRequest = Effect.fnUntraced(function* (
  board: ReadonlyMap<string, BoardEntry>,
  css: string,
  pictures: ReadonlyMap<string, string>,
  assets: ReadonlyMap<string, DiagramAssets>,
  directory: string,
  request: Request,
) {
  const url = new URL(request.url);
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost" && !url.hostname.endsWith(".localhost")) {
    return new Response("Not a local host", { status: 403, headers });
  }
  const path = url.pathname;
  if (request.method === "POST" && path.startsWith("/notes/")) {
    return yield* handleNotePost(board, assets, directory, request, path);
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  }
  const respond = (body: string, status: number, type: string) =>
    new Response(request.method === "HEAD" ? null : body, {
      status,
      headers: { ...headers, "Content-Type": type + "; charset=utf-8" },
    });
  if (path === "/board.css") return respond(css, 200, "text/css");
  if (path === "/") return respond("<!doctype html>" + boardPage(board.values()), 200, "text/html");
  const svg = pictures.get(path);
  if (svg !== undefined) {
    return new Response(request.method === "HEAD" ? null : svg, {
      status: 200,
      headers: { ...svgHeaders, "Content-Type": "image/svg+xml; charset=utf-8" },
    });
  }
  const entry = board.get(path);
  if (!entry) return respond("<!doctype html>" + missingPage(), 404, "text/html");
  const store = yield* loadNotes(directory);
  return respond("<!doctype html>" + reportPage(entry, assets.get(path), {
    notes: notesFor(store, entry.report.reportId, entry.report.version),
    controls: true,
  }), 200, "text/html");
});

function handler(
  board: ReadonlyMap<string, BoardEntry>,
  css: string,
  pictures: ReadonlyMap<string, string>,
  assets: ReadonlyMap<string, DiagramAssets>,
  directory: string,
) {
  return (request: Request): Promise<Response> =>
    Effect.runPromise(handleRequest(board, css, pictures, assets, directory, request).pipe(
      Effect.provide([BunFileSystem.layer, BunPath.layer]),
      Effect.catch((error) =>
        Effect.succeed(new Response("Cannot serve board: " + error.message, { status: 500, headers }))),
    ));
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
    const documents = [...board].flatMap(([url, entry]) => {
      const file = files.get(url);
      return file === undefined ? [] : [{ file, report: entry.report }];
    });
    yield* ensureDiagrams({ directory: options.directory, documents }).pipe(
      Effect.tap((ensured) => Effect.forEach(ensured.failures, (failure) =>
        Console.error(failure.file + ": diagram \"" + failure.diagramId + "\" did not render: " + failure.message))),
      Effect.map(keep),
      Effect.catchTag("DiagramStoreError", (error) => Console.error(error.message)),
    );
    const css = yield* buildStyles;
    const server = yield* Effect.acquireRelease(
      Effect.try({
        try: () => Bun.serve({ hostname: "127.0.0.1", port: options.port, fetch: handler(board, css, pictures, drawn, options.directory) }),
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

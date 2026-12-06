import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Path, Result, Schema } from "effect";
import { makeBoard, reportUrl, type BoardEntry } from "./board.ts";
import {
  createDraft,
  deliverDraft,
  discardDraft,
  emptyNotes,
  loadNotes,
  makeNoteId,
  notesFor,
  updateNotes,
  type NotesFile,
  transactNotes,
  type NotesForRevision,
} from "./notes.ts";
import { sendRecommendations } from "./decision-review.ts";
import { deliverFirstmateChoices } from "./firstmate-choices.ts";
import type { DraftFormValues } from "./notes-view.tsx";
import { checkNoteTarget, noteKinds, parseTargetInput, type NoteKind } from "./note-targets.ts";
import { boardPage, missingPage, reportPage } from "./board-pages.tsx";
import { briefFormat, decodeBrief } from "./brief.ts";
import { diagramReportKey, ensureDiagrams, reportDiagrams, sceneFileName, type EnsuredDiagrams } from "./diagrams.ts";
import type { DiagramAssets } from "./diagram-view.tsx";
import { decodeDocumentJson, decodeStoredDocumentJson } from "./schema.ts";
import { buildStyles } from "./styles.ts";

class BoardError extends Schema.TaggedError<BoardError>()("BoardError", { message: Schema.String }) {}

export const readDocument = Effect.fnUntraced(function*(name: string, source: string, authoring: boolean | undefined = false) {
  const format = briefFormat(name);
  if (format) return yield* decodeBrief(source, format, authoring);
  return yield* (authoring ? decodeDocumentJson(source) : decodeStoredDocumentJson(source));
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
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

const svgHeaders = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src \u0027none\u0027; img-src data:; font-src data:; style-src \u0027unsafe-inline\u0027",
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
  draftForm?: DraftFormValues,
  recommendationError?: string,
): Response {
  return new Response("<!doctype html>" + reportPage(entry, assets.get(reportUrl(entry.report)), {
    notes,
    controls: true,
    draftForm,
    recommendationError,
    message,
  }), {
    status,
    headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
  });
}

function goRevision(entry: BoardEntry, suffix = "#notes"): Response {
  return new Response(null, {
    status: 303,
    headers: { ...headers, Location: reportUrl(entry.report) + suffix },
  });
}

function recommendationReceipt(skippedSent: readonly string[]): string {
  const params = new URLSearchParams({ recommendations: "sent" });
  for (const id of skippedSent) params.append("skipped", id);
  return "?" + params.toString() + "#questions";
}

type NotePath = "/notes/drafts" | "/notes/sends" | "/notes/discards";

function changeNote(entry: BoardEntry, store: NotesFile, form: FormData, path: NotePath) {
  if (path === "/notes/sends") {
    return deliverDraft(store, entry.report, formField(form, "draft"), formField(form, "key"), new Date().toISOString(), entry.decisions.length > 0);
  }
  if (path === "/notes/discards") return discardDraft(store, formField(form, "draft"));
  const kind = formField(form, "kind");
  if (!isNoteKind(kind)) return { error: "Pick a target kind: section, table-row, diagram, or decision." };
  const parsed = parseTargetInput(kind, formField(form, "target"));
  if ("error" in parsed) return parsed;
  const selected = formField(form, "selected").trim() || undefined;
  if (formField(form, "from-question") === "yes" && selected === undefined) return { error: "Choose an option before saving the draft." };
  return createDraft(store, entry.report, {
    draftId: makeNoteId("d"),
    idempotencyKey: makeNoteId("k"),
    reportId: entry.report.reportId,
    version: entry.report.version,
    target: parsed.target,
    text: formField(form, "text"),
    ...(selected === undefined ? {} : { selectedOptionId: selected }),
    createdAt: new Date().toISOString(),
  }, entry.decisions.length > 0);
}

const handleNotePost = Effect.fnUntraced(function* (
  board: ReadonlyMap<string, BoardEntry>,
  assets: ReadonlyMap<string, DiagramAssets>,
  directory: string,
  request: Request,
  path: string,
) {
  if (request.headers.get("Origin") !== new URL(request.url).origin) {
    return new Response("Note changes require the board's own origin.", { status: 403, headers });
  }
  if (path !== "/notes/drafts" && path !== "/notes/sends" && path !== "/notes/discards" && path !== "/notes/recommendations") {
    return new Response("<!doctype html>" + missingPage(), {
      status: 404,
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
    });
  }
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
  const outcome = yield* Effect.result(
    path === "/notes/recommendations"
      ? transactNotes(directory, (store) => entry.state.kind === "active"
        ? sendRecommendations(store, entry.report, formField(form, "key"), new Date().toISOString())
        : { error: "This revision is not open for choices." }).pipe(
          Effect.tap(({ store }) => deliverFirstmateChoices(directory, notesFor(store, entry.report.reportId, version).sent)),
          Effect.map(({ skippedSent }) => goRevision(entry, recommendationReceipt(skippedSent))),
        )
      : updateNotes(directory, (store) => changeNote(entry, store, form, path)).pipe(
        Effect.tap((store) => {
          if (path !== "/notes/sends") return Effect.void;
          const note = store.notes[formField(form, "draft")];
          return note?.state === "sent" ? deliverFirstmateChoices(directory, [note]) : Effect.void;
        }),
        Effect.as(goRevision(entry)),
      ),
  );
  if (Result.isSuccess(outcome)) return outcome.success;
  const store = yield* loadNotes(directory).pipe(Effect.catchTag("NotesError", () => Effect.succeed(emptyNotes())));
  const draftForm = path === "/notes/drafts" ? {
    fromQuestion: formField(form, "from-question") === "yes",
    kind: formField(form, "kind"),
    target: formField(form, "target"),
    text: formField(form, "text"),
    selected: formField(form, "selected"),
  } : undefined;
  return showRevision(entry, assets, notesFor(store, entry.report.reportId, entry.report.version),
    path === "/notes/recommendations" ? undefined : outcome.failure.message,
    "status" in outcome.failure ? outcome.failure.status : 500, draftForm,
    path === "/notes/recommendations" ? outcome.failure.message : undefined);
});

type SceneDownload = { readonly file: string; readonly source: string };
type BoardDiagrams = {
  readonly pictures: ReadonlyMap<string, string>;
  readonly scenes: ReadonlyMap<string, SceneDownload>;
  readonly assets: ReadonlyMap<string, DiagramAssets>;
};

function diagramResponse(
  pictures: BoardDiagrams["pictures"], scenes: BoardDiagrams["scenes"], path: string, head: boolean,
): Response | undefined {
  const svg = pictures.get(path);
  if (svg !== undefined) {
    return new Response(head ? null : svg, {
      headers: { ...svgHeaders, "Content-Type": "image/svg+xml; charset=utf-8" },
    });
  }
  const scene = scenes.get(path);
  if (scene !== undefined) {
    return new Response(head ? null : scene.source, {
      headers: {
        ...headers,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${scene.file}"`,
      },
    });
  }
}

function diagramDraft(entry: BoardEntry, diagramId: string | null): DraftFormValues | undefined {
  if (entry.report.type !== "brief" || diagramId === null ||
    checkNoteTarget(entry.report, { kind: "diagram", diagramId }) !== undefined) return;
  return { fromQuestion: false, kind: "diagram", target: diagramId, selected: "", text: "" };
}

const handleRequest = Effect.fnUntraced(function* (
  board: ReadonlyMap<string, BoardEntry>,
  css: string,
  { pictures, scenes, assets }: BoardDiagrams,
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
  if (path === "/") {
    const store = yield* loadNotes(directory);
    return respond("<!doctype html>" + boardPage(board.values(), store), 200, "text/html");
  }
  const diagram = diagramResponse(pictures, scenes, path, request.method === "HEAD");
  if (diagram) return diagram;
  const entry = board.get(path);
  if (!entry) return respond("<!doctype html>" + missingPage(), 404, "text/html");
  const store = yield* loadNotes(directory);
  return respond("<!doctype html>" + reportPage(entry, assets.get(path), {
    notes: notesFor(store, entry.report.reportId, entry.report.version),
    controls: true,
    draftForm: diagramDraft(entry, url.searchParams.get("noteDiagram")),
    recommendationReceipt: url.searchParams.get("recommendations") === "sent"
      ? { skippedSent: url.searchParams.getAll("skipped") } : undefined,
  }), 200, "text/html");
});

function handler(
  board: ReadonlyMap<string, BoardEntry>,
  css: string,
  diagrams: BoardDiagrams,
  directory: string,
) {
  return (request: Request): Promise<Response> =>
    Effect.runPromise(handleRequest(board, css, diagrams, directory, request).pipe(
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
    const scenes = new Map<string, SceneDownload>();
    const assets = new Map<string, DiagramAssets>();
    const keep = (ensured: EnsuredDiagrams) => {
      for (const [url, entry] of board) {
        const cached = ensured.reports.get(diagramReportKey(entry.report));
        const images = new Map<string, string>();
        for (const [key, { file, svg }] of cached?.images ?? []) {
          const route = "/diagrams/" + encodeURIComponent(file);
          pictures.set(route, svg);
          images.set(key, route);
        }
        const downloads = new Map<string, { href: string; file: string }>();
        for (const { key, notation, source } of reportDiagrams(entry.report)) {
          if (notation !== "excalidraw") continue;
          const file = sceneFileName(entry.report, key);
          const route = url + "/scenes/" + encodeURIComponent(file);
          scenes.set(route, { file, source });
          downloads.set(key, { href: route, file });
        }
        assets.set(url, { images, downloads, errors: cached?.errors ?? new Map<string, string>() });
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
        try: () => Bun.serve({ hostname: "127.0.0.1", port: options.port, fetch: handler(board, css, { pictures, scenes, assets }, options.directory) }),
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

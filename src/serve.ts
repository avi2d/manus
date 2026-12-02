import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Path, Result, Schema } from "effect";
import { makeBoard } from "./board.ts";
import { boardPage, missingPage, reportPage } from "./board-pages.tsx";
import { briefFormat, decodeBrief } from "./brief.ts";
import { decodeDocumentJson } from "./schema.ts";
import { buildStyles } from "./styles.ts";

class BoardError extends Schema.TaggedError<BoardError>()("BoardError", { message: Schema.String }) {}

const readDocument = Effect.fnUntraced(function*(name: string, source: string) {
  const format = briefFormat(name);
  if (format) return yield* decodeBrief(source, format);
  return yield* decodeDocumentJson(source);
});

const loadBoard = Effect.fnUntraced(function*(directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* fs.readDirectory(directory);
  const reports = names.filter((name) => briefFormat(name) !== undefined || name.endsWith(".json")).sort();
  const documents = yield* Effect.forEach(reports, (name) =>
    fs.readFileString(path.join(directory, name)).pipe(
      Effect.flatMap((source) => readDocument(name, source)),
      Effect.mapError((error) => new BoardError({ message: `${name}: ${error.message}` })),
    ));
  return yield* makeBoard(documents);
});

const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function handler(board: Effect.Success<ReturnType<typeof loadBoard>>, css: string) {
  const index = `<!doctype html>${boardPage(board.values())}`;
  return (request: Request): Response => {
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
        headers: { ...headers, "Content-Type": `${type}; charset=utf-8` },
      });

    const path = url.pathname;
    if (path === "/board.css") return respond(css, 200, "text/css");
    if (path === "/") return respond(index, 200, "text/html");
    const entry = board.get(path);
    const body = entry ? reportPage(entry) : missingPage();
    return respond(`<!doctype html>${body}`, entry ? 200 : 404, "text/html");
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
    const board = yield* loadBoard(options.directory);
    const css = yield* buildStyles;
    const server = yield* Effect.acquireRelease(
      Effect.try({
        try: () => Bun.serve({ hostname: "127.0.0.1", port: options.port, fetch: handler(board, css) }),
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
    Effect.catch((error) => Console.error(`Cannot serve board: ${error.message}`).pipe(Effect.as(1))),
  );
});

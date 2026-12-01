#!/usr/bin/env bun
import { BunRuntime } from "@effect/platform-bun";
import { Console, Effect, Result, Schema, SchemaIssue } from "effect";
import { decodeDocumentJson } from "./schema.ts";
import { serve } from "./serve.ts";

class FileReadError extends Schema.TaggedError<FileReadError>()("FileReadError", {
  path: Schema.String,
}) {}

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

function formatPath(parts: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> = []): string {
  let path = "$";
  for (const part of parts) {
    const key = typeof part === "object" ? part.key : part;
    if (typeof key === "number") path += `[${key}]`;
    else if (typeof key === "string" && /^[a-z_$][a-z0-9_$]*$/iu.test(key)) path += `.${key}`;
    else path += `[${JSON.stringify(String(key))}]`;
  }
  return path;
}

const main = Effect.gen(function*() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "serve") return yield* serve(args);
  const [path, ...extra] = args;
  if (command !== "validate" || !path || extra.length > 0) {
    yield* Console.error("Usage: manus validate <file> | manus serve [dir] [--port <0-65535>]");
    return 2;
  }

  const file = yield* Effect.tryPromise({
    try: () => Bun.file(path).text(),
    catch: () => new FileReadError({ path }),
  }).pipe(Effect.result);
  if (Result.isFailure(file)) {
    yield* Console.error(`$: Cannot read ${JSON.stringify(file.failure.path)}`);
    return 1;
  }

  const result = yield* decodeDocumentJson(file.success).pipe(Effect.result);
  if (Result.isFailure(result)) {
    for (const issue of formatIssues(result.failure.issue).issues) {
      yield* Console.error(`${formatPath(issue.path)}: ${issue.message}`);
    }
    return 1;
  }

  yield* Console.log("Valid");
  return 0;
});

BunRuntime.runMain(main.pipe(Effect.tap((code) => Effect.sync(() => {
  process.exitCode = code;
}))));

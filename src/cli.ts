#!/usr/bin/env bun
import { BunFileSystem, BunPath, BunRuntime } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Path, Result, Schema, SchemaAST, SchemaIssue } from "effect";
import { briefFormat, decodeBrief } from "./brief.ts";
import { runExport } from "./export.ts";
import { ensureDiagrams, type DiagramFile } from "./diagrams.ts";
import { guide } from "./guide.ts";
import { notesUsage, runNotes } from "./notes-cli.ts";
import { runPublish } from "./publish.ts";
import { decodeDocument } from "./schema.ts";
import { readDocument, serve } from "./serve.ts";

class FileReadError extends Schema.TaggedError<FileReadError>()("FileReadError", {
  path: Schema.String,
}) {}

import { reportOutline } from "./report-outline.ts";

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

type Issues = ReturnType<typeof formatIssues>["issues"];

// Effect gives a union no issues when none of its members applied to the input.
function isInapplicable(issue: SchemaIssue.Issue): boolean {
  return issue instanceof SchemaIssue.AnyOf && issue.issues.length === 0;
}

function documentTypes(ast: SchemaAST.AST): ReadonlyArray<string> {
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap(documentTypes);
  if (!SchemaAST.isObjects(ast)) return [];
  const type = ast.propertySignatures.find((signature) => signature.name === "type")?.type;
  return type !== undefined && SchemaAST.isLiteral(type) && typeof type.literal === "string"
    ? [type.literal]
    : [];
}

function isObject(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Flattening every member would print a root line naming the members the file does not declare.
function documentErrors(issue: SchemaIssue.Issue, input: unknown): Issues {
  if (!(issue instanceof SchemaIssue.AnyOf)) return formatIssues(issue).issues;
  const applied = issue.issues.filter((member) => !isInapplicable(member));
  if (applied.length === 0) {
    const types = documentTypes(issue.ast).map((type) => JSON.stringify(type)).join(", ");
    return isObject(input)
      ? [{ path: ["type"], message: `Expected one of ${types}` }]
      : [{ path: [], message: `Expected an object whose type is one of ${types}` }];
  }
  return applied.flatMap((member) => formatIssues(member).issues);
}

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

function printErrors(issues: Issues) {
  return Effect.forEach(issues, (issue) => Console.error(`${formatPath(issue.path)}: ${issue.message}`));
}

const render = Effect.fnUntraced(function*(args: readonly string[]) {
  const [directory = "examples", ...extra] = args;
  if (extra.length > 0 || directory.startsWith("-")) {
    yield* Console.error("Usage: manus render [dir]");
    return 2;
  }
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const listing = yield* fs.readDirectory(directory).pipe(
      Effect.mapError((cause) => "Cannot list " + directory + ": " + String(cause)),
    );
    const names = listing.filter((name) => briefFormat(name) !== undefined || name.endsWith(".json")).sort();
    const documents: DiagramFile[] = [];
    const problems: string[] = [];
    for (const name of names) {
      const source = yield* fs.readFileString(path.join(directory, name)).pipe(
        Effect.mapError((cause) => "Cannot read " + name + ": " + String(cause)),
      );
      const decoded = yield* readDocument(name, source).pipe(Effect.result);
      if (Result.isFailure(decoded)) {
        problems.push(name + ": " + decoded.failure.message);
        continue;
      }
      if (decoded.success.type !== "decision") documents.push({ file: name, report: decoded.success });
    }
    const ensured = yield* ensureDiagrams({ directory, documents }).pipe(
      Effect.mapError((cause) => cause.message),
    );
    const failures = [...problems, ...ensured.failures.map((failure) =>
      failure.file + ": diagram \"" + failure.diagramId + "\" did not render: " + failure.message)];
    if (failures.length > 0) yield* Console.error(failures.join("\n"));
    yield* Console.log("Rendered " + ensured.rendered + " diagram(s), " + ensured.skipped + " up to date.");
    return failures.length > 0 ? 1 : 0;
  });
  return yield* program.pipe(
    Effect.provide([BunFileSystem.layer, BunPath.layer]),
    Effect.catch((message) => Console.error(message).pipe(Effect.as(1))),
  );
});
const runValidate = Effect.fnUntraced(function*(command: string | undefined, args: readonly string[]) {
  const [path, ...extra] = args;
  if (command !== "validate" || !path || extra.length > 0) {
    yield* Console.error("Usage: manus validate <file> | manus publish <file> <dir> | manus render [dir] | manus serve [dir] [--port <0-65535>] | manus export <reportId> [dir] --out <file> | manus guide [topic] | " + notesUsage);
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

  const format = briefFormat(path);
  if (format) {
    const brief = yield* decodeBrief(file.success, format).pipe(Effect.result);
    if (Result.isFailure(brief)) {
      yield* Console.error(`${brief.failure.message}\nFile: ${path}`);
      return 1;
    }
    yield* Console.log("Valid");
    return 0;
  }

  const json = yield* decodeJson(file.success).pipe(Effect.result);
  if (Result.isFailure(json)) {
    yield* printErrors(formatIssues(json.failure.issue).issues);
    return 1;
  }

  const result = yield* decodeDocument(json.success).pipe(Effect.result);
  if (Result.isFailure(result)) {
    const issues = documentErrors(result.failure.issue, json.success);
    yield* printErrors(issues);
    if (issues.some((issue) => issue.path?.some((key) => typeof key === "string" && Object.hasOwn(reportOutline, key)))) {
      yield* Console.error(`File: ${path}`);
    }
    return 1;
  }

  yield* Console.log("Valid");
  return 0;
});
const main = Effect.gen(function*() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "publish") return yield* runPublish(args);
  if (command === "serve") return yield* serve(args);
  if (command === "render") return yield* render(args);
  if (command === "export") return yield* runExport(args);
  if (command === "guide") return yield* guide(args);
  if (command === "notes") return yield* runNotes(args);
  return yield* runValidate(command, args);
});

BunRuntime.runMain(main.pipe(Effect.tap((code) => Effect.sync(() => {
  process.exitCode = code;
}))));

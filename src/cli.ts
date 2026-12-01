#!/usr/bin/env bun
import { BunRuntime } from "@effect/platform-bun";
import { Console, Effect, Result, Schema, SchemaAST, SchemaIssue } from "effect";
import { decodeDocumentJson } from "./schema.ts";

class FileReadError extends Schema.TaggedError<FileReadError>()("FileReadError", {
  path: Schema.String,
}) {}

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

// Flattening every member would print a root line naming the members the file does not declare.
function documentErrors(issue: SchemaIssue.Issue): Issues {
  if (!(issue instanceof SchemaIssue.AnyOf)) return formatIssues(issue).issues;
  const applied = issue.issues.filter((member) => !isInapplicable(member));
  if (applied.length === 0) {
    const types = documentTypes(issue.ast).map((type) => JSON.stringify(type)).join(", ");
    return [{ path: ["type"], message: `Expected one of ${types}` }];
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

const main = Effect.gen(function*() {
  const [command, path, ...extra] = process.argv.slice(2);
  if (command !== "validate" || !path || extra.length > 0) {
    yield* Console.error("Usage: manus validate <file>");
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
    for (const issue of documentErrors(result.failure.issue)) {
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

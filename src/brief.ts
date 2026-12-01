import { Effect, Result, Schema, SchemaIssue } from "effect";
import { createScanner, findNodeAtLocation, parseTree, type Node, type ParseError } from "jsonc-parser";
import { Body, checkBody, maxBodyDepth, type BodyNode } from "./body-parts.ts";
import { parseHtmlBody } from "./html-body.ts";
import { BriefRecords, parseOptions } from "./schema.ts";

const JsonBrief = Schema.Struct({ records: BriefRecords, body: Body });
const decodeRecords = Schema.decodeUnknownEffect(Schema.fromJsonString(BriefRecords), parseOptions);
const decodeJsonBrief = Schema.decodeUnknownEffect(Schema.fromJsonString(JsonBrief), parseOptions);
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

class BriefError extends Schema.TaggedError<BriefError>()("BriefError", { message: Schema.String }) {}

export type Brief = typeof BriefRecords.Type & { readonly body: typeof Body.Type };

export function briefFormat(path: string): "html" | "json" | undefined {
  if (path.endsWith(".html")) return "html";
  if (path.endsWith(".report.json")) return "json";
}

function problem(line: number, fix: string): BriefError {
  return new BriefError({ message: `Line ${line}: ${fix}` });
}

function lineAt(source: string, offset: number): number {
  return source.slice(0, offset).split("\n").length;
}

function jsonOffset(root: Node | undefined, path: readonly (string | number)[]): number {
  if (!root) return 0;
  for (let length = path.length; length > 0; length--) {
    const match = findNodeAtLocation(root, path.slice(0, length));
    if (match) return match.offset;
  }
  return root.offset;
}

function jsonPath(key: PropertyKey | { readonly key: PropertyKey }): string | number {
  const value = typeof key === "object" ? key.key : key;
  return typeof value === "number" ? value : String(value);
}

function fieldProblems(source: string, startLine: number, error: Schema.SchemaError): BriefError {
  const errors: ParseError[] = [];
  const root = parseTree(source, errors, { disallowComments: true });
  const firstError = errors[0];
  if (firstError) return problem(startLine + lineAt(source, firstError.offset) - 1, "Fix the JSON syntax here.");
  const issues = formatIssues(error.issue).issues;
  const entries = issues.slice(0, 20).map(({ path, message }) => {
    const keys = path?.map(jsonPath) ?? [];
    const line = startLine + lineAt(source, jsonOffset(root, keys)) - 1;
    const field = keys.length ? `$${keys.map((key) => typeof key === "number" ? `[${key}]` : `.${key}`).join("")}` : "$";
    return problem(line, `Fix ${field}: ${message}`).message;
  });
  return new BriefError({ message: entries.join("\n") || problem(startLine, "Fix the JSON report data.").message });
}

const checkBrief = Effect.fnUntraced(function*(
  records: typeof BriefRecords.Type,
  body: typeof Body.Type,
  lineFor: (path: readonly number[]) => number,
) {
  const issue = checkBody(body, {
    evidence: new Set(records.evidence.map(({ evidenceId }) => evidenceId)),
    questions: new Set(records.questions.map(({ questionId }) => questionId)),
  });
  if (issue) return yield* problem(lineFor(issue.path), issue.fix);
  return { ...records, body } satisfies Brief;
});

function nodeAt(body: readonly BodyNode[], [index, ...children]: readonly number[]): BodyNode | undefined {
  const node = index === undefined ? undefined : body[index];
  if (!children.length) return node;
  if (node && "tag" in node) return nodeAt(node.children, children);
}

const decodeHtmlBrief = Effect.fnUntraced(function*(source: string) {
  const start = /^---\r?\n/u.exec(source);
  if (!start) return yield* problem(1, "Start the report with --- before its JSON records.");
  const end = /^---(?:\r?\n|$)/mu.exec(source.slice(start[0].length));
  if (!end) return yield* problem(2, "Add --- on its own line after the JSON records.");
  const recordsEnd = start[0].length + end.index;
  const bodyStart = recordsEnd + end[0].length;
  const bodyLine = (offset: number) => lineAt(source, bodyStart + offset);
  const body = parseHtmlBody(source.slice(bodyStart));
  if (Result.isFailure(body)) return yield* problem(bodyLine(body.failure.offset), body.failure.fix);
  const recordsSource = source.slice(start[0].length, recordsEnd);
  yield* checkJsonDepth(recordsSource, 2);
  const records = yield* decodeRecords(recordsSource).pipe(
    Effect.mapError((error) => fieldProblems(recordsSource, 2, error)),
  );
  const { nodes, offsets } = body.success;
  return yield* checkBrief(records, nodes, (path) => {
    const node = nodeAt(nodes, path);
    return bodyLine(node ? offsets.get(node) ?? 0 : 0);
  });
});

const checkJsonDepth = Effect.fnUntraced(function*(source: string, startLine: number) {
  const scanner = createScanner(source, true);
  let depth = 0;
  while (scanner.getPosition() < source.length) {
    scanner.scan();
    const offset = scanner.getTokenOffset();
    const token = source[offset];
    if (token === "{" || token === "[") {
      if (++depth > maxBodyDepth * 2 + 4) {
        return yield* problem(startLine + lineAt(source, offset) - 1, "Reduce the nesting in the JSON data.");
      }
    } else if (token === "}" || token === "]") {
      if (--depth < 0) return yield* problem(startLine + lineAt(source, offset) - 1, "Fix the JSON syntax here.");
    }
  }
});

const decodeRichBrief = Effect.fnUntraced(function*(source: string) {
  yield* checkJsonDepth(source, 1);
  const { records, body } = yield* decodeJsonBrief(source).pipe(
    Effect.mapError((error) => fieldProblems(source, 1, error)),
  );
  return yield* checkBrief(records, body, (parts) => {
    const path = parts.flatMap((index, i) => i ? ["children", index] : ["body", index]);
    return lineAt(source, jsonOffset(parseTree(source), path));
  });
});

export const decodeBrief = Effect.fnUntraced(function*(source: string, format: NonNullable<ReturnType<typeof briefFormat>>) {
  if (source.length > 1_000_000) return yield* problem(1, "Keep the report under one million characters.");
  return yield* (format === "html" ? decodeHtmlBrief(source) : decodeRichBrief(source));
});

import { Effect, Result, Schema, SchemaIssue } from "effect";
import { createScanner, findNodeAtLocation, parseTree, type Node, type ParseError } from "jsonc-parser";
import { Body, bodyDiagrams, bodyText, checkBody, maxBodyDepth, type BodyNode } from "./body-parts.ts";
import { parseHtmlBody } from "./html-body.ts";
import { BriefRecords, StoredBriefRecords, parseOptions } from "./schema.ts";
import { formatPath } from "./schema-path.ts";

function briefDecoders(records: typeof BriefRecords) {
  return {
    records: Schema.decodeUnknownEffect(Schema.fromJsonString(records), parseOptions),
    json: Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ records, body: Body })), parseOptions),
  };
}
const authoringDecoders = briefDecoders(BriefRecords);
const storedDecoders = briefDecoders(StoredBriefRecords);
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();
const maxProblems = 20;

class BriefError extends Schema.TaggedError<BriefError>()("BriefError", { message: Schema.String }) {}

export type Brief = typeof BriefRecords.Type & { readonly body: typeof Body.Type };
type Problem = { readonly line: number; readonly fix: string };

export function briefFormat(path: string): "html" | "json" | undefined {
  if (path.endsWith(".html")) return "html";
  if (path.endsWith(".report.json")) return "json";
}

function briefError(problems: readonly Problem[]): BriefError {
  return new BriefError({
    message: problems.slice(0, maxProblems).map(({ line, fix }) => `Line ${line}: ${fix}`).join("\n"),
  });
}

function problem(line: number, fix: string): BriefError {
  return briefError([{ line, fix }]);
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

function fieldProblems(source: string, startLine: number, error: Schema.SchemaError): readonly Problem[] {
  const errors: ParseError[] = [];
  const root = parseTree(source, errors, { disallowComments: true });
  const firstError = errors[0];
  if (firstError) return [{ line: startLine + lineAt(source, firstError.offset) - 1, fix: "Fix the JSON syntax here." }];
  const problems = formatIssues(error.issue).issues.map(({ path, message }) => {
    const keys = path?.map(jsonPath) ?? [];
    const line = startLine + lineAt(source, jsonOffset(root, keys)) - 1;
    const field = formatPath(keys);
    return { line, fix: `Fix ${field}: ${message}` };
  });
  return problems.length ? problems : [{ line: startLine, fix: "Fix the JSON report data." }];
}

function depthProblem(source: string, startLine: number): Problem | undefined {
  const scanner = createScanner(source, true);
  let depth = 0;
  while (scanner.getPosition() < source.length) {
    scanner.scan();
    const offset = scanner.getTokenOffset();
    const token = source[offset];
    if (token === "{" || token === "[") {
      if (++depth > maxBodyDepth * 2 + 4) {
        return { line: startLine + lineAt(source, offset) - 1, fix: "Reduce the nesting in the JSON data." };
      }
    } else if (token === "}" || token === "]") {
      if (--depth < 0) return { line: startLine + lineAt(source, offset) - 1, fix: "Fix the JSON syntax here." };
    }
  }
}

function decodeJson<A>(
  decode: (source: string) => Effect.Effect<A, Schema.SchemaError>,
  source: string,
  startLine: number,
): Effect.Effect<A, readonly Problem[]> {
  const deep = depthProblem(source, startLine);
  if (deep) return Effect.fail([deep]);
  return decode(source).pipe(Effect.mapError((error) => fieldProblems(source, startLine, error)));
}

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

function hasThesisAccent(node: BodyNode): boolean {
  if ("text" in node || node.tag === "diagram") return false;
  return (node.tag === "strong" && /[\p{L}\p{N}]/u.test(bodyText(node))) || node.children.some(hasThesisAccent);
}

function contextIssues([context]: typeof Body.Type): ReturnType<typeof checkBody> {
  if (!context || !("tag" in context) || (context.tag !== "ul" && context.tag !== "ol") ||
    !context.children.length) {
    return [{
      path: [0], fix: "Context first: Open the brief with a nonempty list (<ul> or <ol>) of decision theses.",
    }];
  }
  return context.children.flatMap((item, index) => {
    if (!("tag" in item) || item.tag !== "li") return [];
    const text = bodyText(item).replace(/\s+/gu, " ").trim();
    const hasBlock = item.children.some((child) =>
      "tag" in child && (child.tag === "p" || child.tag === "ul" || child.tag === "ol"));
    if (!hasBlock && /[\p{L}\p{N}]/u.test(text) && [...sentences.segment(text)].length === 1) {
      return hasThesisAccent(item) ? [] : [{
        path: [0, index], fix: "Context first: Bold a key word or phrase in each thesis with <strong>.",
      }];
    }
    return [{ path: [0, index], fix: "Context first: Write one sentence in each thesis, without paragraphs or sublists." }];
  });
}

const checkBrief = Effect.fnUntraced(function*(
  records: typeof BriefRecords.Type,
  body: typeof Body.Type,
  lineFor: (path: readonly number[]) => number,
  authoring: boolean,
) {
  const issues = checkBody(body, {
    evidence: new Set(records.evidence.map(({ evidenceId }) => evidenceId)),
    questions: new Set(records.questions.map(({ questionId }) => questionId)),
  }, authoring);
  if (issues.length) return yield* briefError(issues.map(({ path, fix }) => ({ line: lineFor(path), fix })));
  const rules = [...contextIssues(body)];
  if (!bodyDiagrams(body).length) {
    rules.push({
      path: [0], fix: "Visualization over text: Add at least one diagram to the brief body.",
    });
  }
  if (rules.length) return yield* briefError(rules.map(({ path, fix }) => ({ line: lineFor(path), fix })));
  return { ...records, body } satisfies Brief;
});

function nodeAt(body: readonly BodyNode[], [index, ...children]: readonly number[]): BodyNode | undefined {
  const node = index === undefined ? undefined : body[index];
  if (!children.length) return node;
  if (node && "tag" in node && "children" in node) return nodeAt(node.children, children);
}

const decodeHtmlBrief = Effect.fnUntraced(function*(source: string, authoring: boolean) {
  const start = /^---\r?\n/u.exec(source);
  if (!start) return yield* problem(1, "Start the report with --- before its JSON records.");
  const end = /^---(?:\r?\n|$)/mu.exec(source.slice(start[0].length));
  if (!end) return yield* problem(2, "Add --- on its own line after the JSON records.");
  const recordsEnd = start[0].length + end.index;
  const bodyStart = recordsEnd + end[0].length;
  const bodyLine = (offset: number) => lineAt(source, bodyStart + offset);
  const body = parseHtmlBody(source.slice(bodyStart));
  const bodyProblems = Result.isFailure(body)
    ? body.failure.map(({ offset, fix }) => ({ line: bodyLine(offset), fix }))
    : [];
  const records = yield* decodeJson((authoring ? authoringDecoders : storedDecoders).records, source.slice(start[0].length, recordsEnd), 2).pipe(
    Effect.mapError((problems) => briefError([...problems, ...bodyProblems])),
  );
  if (Result.isFailure(body)) return yield* briefError(bodyProblems);
  const { nodes, offsets } = body.success;
  return yield* checkBrief(records, nodes, (path) => {
    const node = nodeAt(nodes, path);
    return bodyLine(node ? offsets.get(node) ?? 0 : 0);
  }, authoring);
});

const decodeRichBrief = Effect.fnUntraced(function*(source: string, authoring: boolean) {
  const { records, body } = yield* decodeJson((authoring ? authoringDecoders : storedDecoders).json, source, 1).pipe(Effect.mapError(briefError));
  const root = parseTree(source);
  return yield* checkBrief(records, body, (parts) => {
    const path = parts.flatMap((index, i) => i ? ["children", index] : ["body", index]);
    return lineAt(source, jsonOffset(root, path));
  }, authoring);
});

export const decodeBrief = Effect.fnUntraced(function*(source: string, format: NonNullable<ReturnType<typeof briefFormat>>, authoring: boolean | undefined = true) {
  if (source.length > 1_000_000) return yield* problem(1, "Keep the report under one million characters.");
  return yield* (format === "html" ? decodeHtmlBrief(source, authoring) : decodeRichBrief(source, authoring));
});

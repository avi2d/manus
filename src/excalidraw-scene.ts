import { Effect, Option, Predicate, Result, Schema, SchemaIssue, SchemaParser } from "effect";
import { formatPath } from "./schema-path.ts";

const maxSceneBytes = 128 * 1024;
const maxElements = 100;
const maxCoordinate = 10_000;

function between(minimum: number, maximum: number) {
  return Schema.Finite.check(Schema.isBetween({ minimum, maximum }));
}

const Id = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,80}$/u));
const Color = Schema.String.check(Schema.isPattern(/^(?:#[a-f0-9]{3}|#[a-f0-9]{6}|transparent)$/iu));
const Coordinate = between(-maxCoordinate, maxCoordinate);
const Size = between(0, maxCoordinate);
const Counter = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));
const Angle = between(-2 * Math.PI, 2 * Math.PI);
const UnitFraction = between(0, 1);
const Point = Schema.Tuple([Coordinate, Coordinate]);
const FixedPoint = Schema.Tuple([between(-2, 3), between(-2, 3)]);
function notXmlText(character: string): boolean {
  const point = character.codePointAt(0) ?? 0;
  return (point < 32 && point !== 9 && point !== 10 && point !== 13) ||
    (point >= 0xd800 && point <= 0xdfff) || point === 0xfffe || point === 0xffff;
}

const Label = Schema.String.check(
  Schema.isMaxLength(500),
  Schema.makeFilter((text) => Array.from(text).some(notXmlText)
    ? "Remove characters that cannot appear in SVG text."
    : undefined),
);

const boundElement = Schema.Struct({ id: Id, type: Schema.Literals(["arrow", "text"]) });
const base = {
  id: Id,
  x: Coordinate,
  y: Coordinate,
  width: Size,
  height: Size,
  angle: Angle,
  strokeColor: Color,
  backgroundColor: Color,
  fillStyle: Schema.Literals(["hachure", "cross-hatch", "solid", "zigzag"]),
  strokeWidth: between(0.25, 16),
  strokeStyle: Schema.Literals(["solid", "dashed", "dotted"]),
  roughness: between(0, 3),
  opacity: between(0, 100),
  roundness: Schema.NullOr(Schema.Struct({
    type: Schema.Literals([1, 2, 3]),
    value: Schema.optionalKey(between(0, 100)),
  })),
  seed: Counter,
  version: Counter,
  versionNonce: Counter,
  isDeleted: Schema.Literal(false),
  groupIds: Schema.Array(Id).check(Schema.isMaxLength(8)),
  frameId: Schema.Null,
  boundElements: Schema.NullOr(Schema.Array(boundElement).check(Schema.isMaxLength(maxElements))),
  index: Schema.optionalKey(Schema.NullOr(Id)),
  updated: Counter,
  created: Schema.optionalKey(Schema.NullOr(Counter)),
  link: Schema.Null,
  locked: Schema.Boolean,
};
const Shape = Schema.Struct({ ...base, type: Schema.Literals(["rectangle", "ellipse", "diamond"]) });
const Text = Schema.Struct({
  ...base,
  type: Schema.Literal("text"),
  text: Label,
  originalText: Label,
  fontSize: between(8, 96),
  fontFamily: Schema.Literal(5).annotate({ expected: "5 (Excalifont)" }),
  baseFontSize: Schema.optionalKey(Schema.Null),
  textAlign: Schema.Literals(["left", "center", "right"]),
  verticalAlign: Schema.Literals(["top", "middle", "bottom"]),
  containerId: Schema.NullOr(Id),
  autoResize: Schema.Boolean,
  lineHeight: between(0.5, 3),
  labelPosition: Schema.optionalKey(Schema.NullOr(UnitFraction)),
});
const Binding = Schema.Union([
  Schema.Struct({
    elementId: Id,
    fixedPoint: FixedPoint,
    mode: Schema.Literals(["inside", "orbit", "skip"]),
    focus: Schema.optionalKey(between(-1, 1)),
    gap: Schema.optionalKey(Size),
  }),
  Schema.Struct({
    elementId: Id,
    focus: between(-1, 1),
    gap: Size,
    fixedPoint: Schema.optionalKey(Schema.NullOr(FixedPoint)),
  }),
]);
const Arrowhead = Schema.NullOr(Schema.Literals([
  "arrow", "bar", "dot", "circle", "circle_outline", "triangle", "triangle_outline", "diamond", "diamond_outline",
  "crowfoot_one", "crowfoot_many", "crowfoot_one_or_many", "cardinality_one", "cardinality_many",
  "cardinality_one_or_many", "cardinality_exactly_one", "cardinality_zero_or_one", "cardinality_zero_or_many",
]));
const connector = {
  ...base,
  points: Schema.Array(Point).check(Schema.isMinLength(2), Schema.isMaxLength(32)),
  lastCommittedPoint: Schema.optionalKey(Schema.NullOr(Point)),
  startBinding: Schema.NullOr(Binding),
  endBinding: Schema.NullOr(Binding),
  startArrowhead: Arrowhead,
  endArrowhead: Arrowhead,
};
const Arrow = Schema.Struct({
  ...connector,
  type: Schema.Literal("arrow"),
  elbowed: Schema.optionalKey(Schema.Literal(false)),
  fixedSegments: Schema.optionalKey(Schema.Null),
  startIsSpecial: Schema.optionalKey(Schema.Null),
  endIsSpecial: Schema.optionalKey(Schema.Null),
});
const Line = Schema.Struct({ ...connector, type: Schema.Literal("line"), polygon: Schema.optionalKey(Schema.Boolean) });
const ElementType = Schema.Literals(["rectangle", "ellipse", "diamond", "text", "arrow", "line"]);
const ElementTag = Schema.Struct({ type: ElementType });
type Element = typeof Shape.Type | typeof Text.Type | typeof Arrow.Type | typeof Line.Type;

const Element = Schema.declareConstructor<Element>()(
  [Shape, Text, Arrow, Line, ElementTag],
  ([shape, text, arrow, line, tag]) => (input, ast, options) => {
    if (Predicate.isObject(input)) {
      switch (input.type) {
        case "rectangle":
        case "ellipse":
        case "diamond": return SchemaParser.decodeUnknownEffect(shape)(input, options);
        case "text": return SchemaParser.decodeUnknownEffect(text)(input, options);
        case "arrow": return SchemaParser.decodeUnknownEffect(arrow)(input, options);
        case "line": return SchemaParser.decodeUnknownEffect(line)(input, options);
      }
    }
    return SchemaParser.decodeUnknownEffect(tag)(input, { ...options, onExcessProperty: "ignore" }).pipe(
      Effect.flatMap(() => Effect.fail(new SchemaIssue.InvalidType(ast, Option.some(input)))),
    );
  },
);
type FieldIssue = { readonly path: readonly (string | number)[]; readonly issue: string };

function isShape(element: Element): element is typeof Shape.Type {
  return element.type === "rectangle" || element.type === "ellipse" || element.type === "diamond";
}

function isConnector(element: Element): element is typeof Arrow.Type | typeof Line.Type {
  return element.type === "arrow" || element.type === "line";
}

function hasBacklink(element: Element, id: string, type: "arrow" | "text"): boolean {
  return element.boundElements?.some((binding) => binding.id === id && binding.type === type) ?? false;
}

function containerProblem(element: typeof Text.Type, byId: ReadonlyMap<string, Element>): FieldIssue | undefined {
  if (element.containerId === null) return;
  const parent = byId.get(element.containerId);
  if (!parent || !(isShape(parent) || parent.type === "arrow") || !hasBacklink(parent, element.id, "text")) {
    return { path: ["containerId"], issue: "Bind text to a shape or arrow that lists this label in boundElements." };
  }
}

function endpointProblem(element: typeof Arrow.Type | typeof Line.Type, byId: ReadonlyMap<string, Element>): FieldIssue | undefined {
  for (const field of ["startBinding", "endBinding"] as const) {
    const binding = element[field];
    if (!binding) continue;
    const target = byId.get(binding.elementId);
    if (!target || !isShape(target) || !hasBacklink(target, element.id, "arrow")) {
      return { path: [field, "elementId"], issue: "Bind the endpoint to a shape that lists this connector in boundElements." };
    }
  }
}

function backlinkProblem(element: Element, byId: ReadonlyMap<string, Element>): FieldIssue | undefined {
  const seen = new Set<string>();
  let hasLabel = false;
  for (const [index, binding] of (element.boundElements ?? []).entries()) {
    const target = byId.get(binding.id);
    const duplicate = seen.has(binding.id) || (binding.type === "text" && hasLabel);
    const matches = binding.type === "text"
      ? target?.type === "text" && target.containerId === element.id
      : isShape(element) && target && isConnector(target) &&
        (target.startBinding?.elementId === element.id || target.endBinding?.elementId === element.id);
    if (duplicate || !matches) {
      return { path: ["boundElements", index], issue: "List each connector once and at most one label, with a matching binding back to this element." };
    }
    seen.add(binding.id);
    hasLabel ||= binding.type === "text";
  }
}

function sceneProblem(elements: readonly Element[]): FieldIssue | undefined {
  const byId = new Map<string, Element>();
  for (const [index, element] of elements.entries()) {
    if (byId.has(element.id)) return { path: ["elements", index, "id"], issue: "Use a unique element ID." };
    byId.set(element.id, element);
  }
  for (const [index, element] of elements.entries()) {
    const forwardProblem = element.type === "text" ? containerProblem(element, byId)
      : isConnector(element) ? endpointProblem(element, byId) : undefined;
    if (forwardProblem) return { path: ["elements", index, ...forwardProblem.path], issue: forwardProblem.issue };
  }
  for (const [index, element] of elements.entries()) {
    const problem = backlinkProblem(element, byId);
    if (problem) return { path: ["elements", index, ...problem.path], issue: problem.issue };
  }
}

const EmptyObject = Schema.Record(Schema.String, Schema.Unknown).check(
  Schema.makeFilter((record) => Object.keys(record).length > 0 ? "Use an empty object." : undefined),
);

const Scene = Schema.Struct({
  type: Schema.Literal("excalidraw"),
  version: Schema.Literal(2),
  source: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  elements: Schema.NonEmptyArray(Element).check(Schema.isMaxLength(maxElements)),
  appState: Schema.optionalKey(Schema.Struct({
    viewBackgroundColor: Schema.optionalKey(Color),
    gridSize: Schema.optionalKey(Schema.NullOr(between(1, 100))),
    gridStep: Schema.optionalKey(between(1, 100)),
    gridModeEnabled: Schema.optionalKey(Schema.Boolean),
    lockedMultiSelections: Schema.optionalKey(EmptyObject),
  })),
  files: Schema.optionalKey(EmptyObject),
}).check(Schema.makeFilter(({ elements }) => sceneProblem(elements)));

export type ExcalidrawScene = typeof Scene.Type;

const decodeScene = Schema.decodeUnknownResult(Schema.fromJsonString(Scene), { onExcessProperty: "error" });
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

export function decodeExcalidraw(source: string): Result.Result<ExcalidrawScene, string> {
  if (source.length > maxSceneBytes || new TextEncoder().encode(source).byteLength > maxSceneBytes) {
    return Result.fail("Keep .excalidraw scenes at or below 128 KiB.");
  }
  return Result.mapError(decodeScene(source), ({ issue }) => {
    const [first] = formatIssues(issue).issues;
    return first ? `Excalidraw scene ${formatPath(first.path)}: ${first.message}` : "Use valid .excalidraw JSON.";
  });
}

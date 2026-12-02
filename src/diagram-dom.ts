export type Shape = {
  readonly localName: string;
  readonly textContent: string | null;
  readonly children: ArrayLike<Shape>;
  getAttribute(name: string): string | null;
};

type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export const charWidth = 8;
const lineHeight = 18;
const identity: Matrix = [1, 0, 0, 1, 0, 0];
const hidden = new Set([
  "style", "defs", "marker", "title", "desc", "clippath", "mask", "pattern",
  "lineargradient", "radialgradient", "filter", "symbol", "metadata", "script",
]);

function numberAttr(shape: Shape, name: string): number {
  const value = Number.parseFloat(shape.getAttribute(name) ?? "");
  return Number.isFinite(value) ? value : 0;
}

function fromPoints(points: ReadonlyArray<readonly [number, number]>): Box | undefined {
  if (points.length === 0) return undefined;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function corners(box: Box): Array<readonly [number, number]> {
  return [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]];
}

function multiply(left: Matrix, right: Matrix): Matrix {
  const [a, b, c, d, e, f] = left;
  const [g, h, i, j, k, l] = right;
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

function transformStep(name: string, args: readonly number[]): Matrix {
  const [first = 0, second, third = 0, fourth = 0, fifth = 0, sixth = 0] = args;
  if (name === "translate") return [1, 0, 0, 1, first, second ?? 0];
  if (name === "scale") return [first, 0, 0, second ?? first, 0, 0];
  if (name === "matrix") return [first, second ?? 0, third, fourth, fifth, sixth];
  if (name === "rotate") {
    const angle = (first * Math.PI) / 180;
    const turn: Matrix = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
    const around = second ?? 0;
    return multiply(multiply([1, 0, 0, 1, around, third], turn), [1, 0, 0, 1, -around, -third]);
  }
  return identity;
}

function parseTransform(value: string | null): Matrix {
  let matrix = identity;
  for (const [, name = "", body = ""] of (value ?? "").matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
    const args = body.split(/[\s,]+/).filter((part) => part !== "").map(Number).filter(Number.isFinite);
    matrix = multiply(matrix, transformStep(name, args));
  }
  return matrix;
}

function applyMatrix(box: Box, [a, b, c, d, e, f]: Matrix): Box | undefined {
  return fromPoints(corners(box).map(([x, y]) => [a * x + c * y + e, b * x + d * y + f] as const));
}

const pathArity: Readonly<Record<string, number>> = { m: 2, l: 2, t: 2, h: 1, v: 1, c: 6, s: 4, q: 4, a: 7 };
type Point = readonly [number, number];

function pathStep(command: string, group: readonly number[], from: Point): Point[] {
  const [x, y] = from;
  if (command === "h") return [[x + (group[0] ?? 0), y]];
  if (command === "v") return [[x, y + (group[0] ?? 0)]];
  const coordinates = command === "a" ? group.slice(5) : group;
  const points: Point[] = [];
  for (let at = 0; at + 1 < coordinates.length; at += 2) points.push([x + (coordinates[at] ?? 0), y + (coordinates[at + 1] ?? 0)]);
  return points;
}

function stepOrigin(letter: string, cursor: Point): Point {
  if (letter !== letter.toUpperCase()) return cursor;
  if (letter === "H") return [0, cursor[1]];
  if (letter === "V") return [cursor[0], 0];
  return [0, 0];
}

function commandPoints(letter: string, numbers: readonly number[], from: Point): Point[] {
  const command = letter.toLowerCase();
  const arity = pathArity[command] ?? numbers.length + 1;
  const points: Point[] = [];
  let cursor = from;
  for (let at = 0; at + arity <= numbers.length; at += arity) {
    const step = pathStep(command, numbers.slice(at, at + arity), stepOrigin(letter, cursor));
    points.push(...step);
    cursor = step.at(-1) ?? cursor;
  }
  return points;
}

function pathPoints(d: string): Point[] {
  const points: Point[] = [];
  let cursor: Point = [0, 0];
  let start: Point = [0, 0];
  for (const [, letter = "", body = ""] of d.matchAll(/([MmLlTtHhVvCcSsQqAaZz])([^MmLlTtHhVvCcSsQqAaZz]*)/g)) {
    if (letter === "z" || letter === "Z") {
      cursor = start;
      continue;
    }
    const numbers = [...body.matchAll(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g)].map(([value]) => Number(value));
    const step = commandPoints(letter, numbers, cursor);
    if ((letter === "m" || letter === "M") && step[0] !== undefined) start = step[0];
    points.push(...step);
    cursor = step.at(-1) ?? cursor;
  }
  return points;
}

function textLines(shape: Shape): string[] {
  const spans = Array.from(shape.children).filter((child) => child.localName === "tspan");
  if (spans.length > 0) return spans.map((span) => span.textContent ?? "");
  return (shape.textContent ?? "").split("\n");
}

function textBox(shape: Shape): Box | undefined {
  const lines = textLines(shape);
  if (lines.every((line) => line === "")) return undefined;
  const width = Math.max(...lines.map((line) => line.length * charWidth));
  const height = lines.length * lineHeight;
  const anchor = shape.getAttribute("text-anchor") ?? /text-anchor\s*:\s*(\w+)/.exec(shape.getAttribute("style") ?? "")?.[1];
  const x = numberAttr(shape, "x") - (anchor === "middle" ? width / 2 : anchor === "end" ? width : 0);
  const baseline = shape.getAttribute("dominant-baseline");
  const top = baseline === "middle" || baseline === "central" ? numberAttr(shape, "y") - height / 2
    : Array.from(shape.children).some((child) => child.getAttribute("y")?.endsWith("em")) ? 0
    : numberAttr(shape, "y") - lineHeight * 0.8;
  return { x, y: top, width, height };
}

function union(boxes: readonly Box[]): Box | undefined {
  return fromPoints(boxes.flatMap(corners));
}

function shapeBox(shape: Shape): Box | undefined {
  const name = shape.localName.toLowerCase();
  if (hidden.has(name)) return undefined;
  switch (name) {
    case "text":
    case "tspan": return textBox(shape);
    case "rect":
    case "image":
    case "foreignobject": {
      const width = numberAttr(shape, "width");
      const height = numberAttr(shape, "height");
      return width === 0 && height === 0 ? undefined : { x: numberAttr(shape, "x"), y: numberAttr(shape, "y"), width, height };
    }
    case "circle": {
      const r = numberAttr(shape, "r");
      return { x: numberAttr(shape, "cx") - r, y: numberAttr(shape, "cy") - r, width: 2 * r, height: 2 * r };
    }
    case "ellipse": {
      const rx = numberAttr(shape, "rx");
      const ry = numberAttr(shape, "ry");
      return { x: numberAttr(shape, "cx") - rx, y: numberAttr(shape, "cy") - ry, width: 2 * rx, height: 2 * ry };
    }
    case "line":
      return fromPoints([[numberAttr(shape, "x1"), numberAttr(shape, "y1")], [numberAttr(shape, "x2"), numberAttr(shape, "y2")]]);
    case "polygon":
    case "polyline": {
      const numbers = (shape.getAttribute("points") ?? "").split(/[\s,]+/).filter((part) => part !== "").map(Number);
      const pairs: Array<readonly [number, number]> = [];
      for (let at = 0; at + 1 < numbers.length; at += 2) pairs.push([numbers[at] ?? 0, numbers[at + 1] ?? 0]);
      return fromPoints(pairs);
    }
    case "path": return fromPoints(pathPoints(shape.getAttribute("d") ?? ""));
    default: return union(Array.from(shape.children).flatMap((child) => {
      const box = shapeBox(child);
      const placed = box && applyMatrix(box, parseTransform(child.getAttribute("transform")));
      return placed ? [placed] : [];
    }));
  }
}

export function measureShape(shape: Shape): Box {
  return shapeBox(shape) ?? { x: 0, y: 0, width: 0, height: 0 };
}

export function cssEscape(value: string): string {
  return value.replace(/[^\w-]/g, (char) => "\\" + char).replace(/^(-?)(\d)/, (_, dash: string, digit: string) => dash + "\\3" + digit + " ");
}

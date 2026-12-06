import { expect, test } from "bun:test";
import { Effect, Result } from "effect";
import { JSDOM } from "jsdom";
import { decodeExcalidraw, type ExcalidrawScene } from "../../src/excalidraw-scene.ts";
import { normalizeExcalidrawElements, renderExcalidraw } from "../../src/excalidraw-svg.ts";

const brief = Bun.file(new URL("../../examples/briefs/lamp-excalidraw.html", import.meta.url));
const shapeTypes = ["rectangle", "ellipse", "diamond"] as const;
const hatchStyles = ["hachure", "cross-hatch"] as const;
const shapeCases = shapeTypes.flatMap((shape) => hatchStyles.map((fill) => ({ shape, fill })));

async function sceneWithShape(color: string, fill: ExcalidrawScene["elements"][number]["fillStyle"], {
  bound = true, labelColor = "#1e1e1e", shape = "rectangle",
}: { bound?: boolean; labelColor?: string; shape?: typeof shapeTypes[number] } = {}) {
  const html = await brief.text();
  const source = /<diagram[^>]*>([\s\S]*?)<\/diagram>/.exec(html)?.[1];
  if (source === undefined) throw new Error("Expected the lamp scene.");
  const scene = decodeExcalidraw(source);
  if (Result.isFailure(scene)) throw new Error(scene.failure);
  const elements = scene.success.elements.map((element) => {
    if (element.id === "timer") return {
      ...element, type: shape, backgroundColor: color, fillStyle: fill,
      boundElements: bound ? element.boundElements : element.boundElements?.filter((binding) => binding.type !== "text"),
    };
    if (element.type === "text" && element.id === "timer-label") return {
      ...element, strokeColor: labelColor, containerId: bound ? element.containerId : null,
    };
    return element;
  });
  const changed = decodeExcalidraw(JSON.stringify({ ...scene.success, elements, appState: { viewBackgroundColor: "#121212" } }));
  if (Result.isFailure(changed)) throw new Error(changed.failure);
  return changed.success;
}

function luminance(color: string): number {
  if (!/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/iu.test(color)) throw new Error("Expected an opaque hex color.");
  const hex = color.slice(1);
  const rgb = parseInt(hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex, 16);
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
    const value = ((rgb >> (16 - 8 * index)) & 255) / 255;
    return sum + weight * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  }, 0);
}

function contrast(first: string, second: string): number {
  const values = [luminance(first), luminance(second)];
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
}

function timer(elements: ReadonlyArray<ExcalidrawScene["elements"][number]>) {
  const shape = elements.find((element) => element.id === "timer");
  if (!shape) throw new Error("Expected the timer shape.");
  return shape;
}

test.each(shapeCases)("gives dark labels WCAG 2.x SC 1.4.3 contrast on $shape $fill instead of a tint below 4.5:1", async ({ shape, fill }) => {
  const scene = await sceneWithShape("#301060", fill, { shape });
  const result = timer(normalizeExcalidrawElements(scene));
  expect(result.fillStyle).toBe("solid");
  expect(contrast("#1e1e1e", result.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  expect(timer(scene.elements)).toMatchObject({ fillStyle: fill, backgroundColor: "#301060" });
});

test.each(shapeCases.flatMap((entry) => ["#fff", "#ffffff", "transparent"].map((labelColor) => ({ ...entry, labelColor }))))(
  "keeps $labelColor labels on $shape $fill instead of putting them over a light tint",
  async ({ shape, fill, labelColor }) => {
    const scene = await sceneWithShape("#1e3a8a", fill, { shape, labelColor });
    expect(timer(normalizeExcalidrawElements(scene))).toEqual(timer(scene.elements));
  },
);

test.each(hatchStyles)("gives shorthand dark labels WCAG contrast on %s instead of misreading three-digit colors", async (fill) => {
  const scene = await sceneWithShape("#316", fill, { labelColor: "#111" });
  const result = timer(normalizeExcalidrawElements(scene));
  expect(result.fillStyle).toBe("solid");
  expect(contrast("#111", result.backgroundColor)).toBeGreaterThanOrEqual(4.5);
});

test("keeps dark hatching on a shape without bound text instead of restyling it", async () => {
  const scene = await sceneWithShape("#301060", "hachure", { bound: false });
  expect(normalizeExcalidrawElements(scene)[0]).toEqual(scene.elements[0]);
});

test("keeps a light hatched shape with bound text instead of flattening every pattern", async () => {
  const scene = await sceneWithShape("#edf1ff", "hachure");
  expect(normalizeExcalidrawElements(scene)[0]).toEqual(scene.elements[0]);
});

test("renders white labels without a light solid fill instead of losing contrast on a dark canvas", async () => {
  const scene = await sceneWithShape("#1e3a8a", "hachure", { labelColor: "#ffffff" });
  const elements = scene.elements.filter((element) => element.id === "timer" || element.id === "timer-label")
    .map((element) => ({ ...element, boundElements: element.boundElements?.filter((binding) => binding.type === "text") ?? null }));
  const svg = await Effect.runPromise(renderExcalidraw(JSON.stringify({ ...scene, elements })));
  const dom = new JSDOM(svg, { contentType: "image/svg+xml" });
  try {
    const document = dom.window.document;
    const label = [...document.querySelectorAll("text")].find((node) => node.textContent === "Timer expires");
    expect(label?.getAttribute("fill")).toBe("#ffffff");
    const solidFills = [...document.querySelectorAll("path, rect")].map((node) => node.getAttribute("fill"))
      .filter((color): color is string => color !== null && color !== "none");
    expect(solidFills.length).toBeGreaterThan(0);
    for (const fill of solidFills) expect(contrast("#ffffff", fill)).toBeGreaterThanOrEqual(4.5);
  } finally {
    dom.window.close();
  }
});

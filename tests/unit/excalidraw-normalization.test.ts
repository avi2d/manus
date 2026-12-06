import { expect, test } from "bun:test";
import { Result } from "effect";
import { decodeExcalidraw } from "../../src/excalidraw-scene.ts";
import { normalizeExcalidrawElements } from "../../src/excalidraw-svg.ts";

const brief = Bun.file(new URL("../../examples/briefs/lamp-excalidraw.html", import.meta.url));

async function sceneWithShape(color: string, fill: string, bound = true) {
  const html = await brief.text();
  const source = /<diagram[^>]*>([\s\S]*?)<\/diagram>/.exec(html)?.[1];
  if (source === undefined) throw new Error("Expected the lamp scene.");
  const changed = source.replace('"backgroundColor":"#edf1ff","fillStyle":"solid"', `"backgroundColor":"${color}","fillStyle":"${fill}"`);
  const scene = decodeExcalidraw(changed);
  if (Result.isFailure(scene)) throw new Error(scene.failure);
  if (bound) return scene.success;
  const [first, ...rest] = scene.success.elements;
  return { ...scene.success, elements: [{ ...first, boundElements: null }, ...rest] } as const;
}

test.each(["hachure", "cross-hatch"])("replaces dark %s beneath bound text with a light tint instead of leaving the label obscured", async (fill) => {
  const scene = await sceneWithShape("#301060", fill);
  const result = normalizeExcalidrawElements(scene);
  expect(result[0]).toMatchObject({ fillStyle: "solid", backgroundColor: "#d6cfdf" });
  expect(scene.elements[0]).toMatchObject({ fillStyle: fill, backgroundColor: "#301060" });
});

test("keeps dark hatching on a shape without bound text instead of restyling it", async () => {
  const scene = await sceneWithShape("#301060", "hachure", false);
  expect(normalizeExcalidrawElements(scene)[0]).toEqual(scene.elements[0]);
});

test("keeps a light hatched shape with bound text instead of flattening every pattern", async () => {
  const scene = await sceneWithShape("#edf1ff", "hachure");
  expect(normalizeExcalidrawElements(scene)[0]).toEqual(scene.elements[0]);
});

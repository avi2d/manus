import { expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { cli, withBoard } from "./support/board.ts";

const fixture = Bun.file(new URL("../../examples/briefs/lamp-excalidraw.html", import.meta.url));

function lampScene(brief: string): string {
  const source = /<diagram[^>]*>([\s\S]*?)<\/diagram>/.exec(brief)?.[1]?.trim();
  if (source === undefined) throw new Error("Expected a diagram in the lamp brief.");
  return source;
}

test.each([
  ["an image element", '"type":"rectangle"', '"type":"image"', "$.elements[0].type:"],
  ["a second element with the same ID", '"id":"lamp","type"', '"id":"timer","type"', "$.elements[2].id:"],
  ["an arrow bound to an absent shape", '"elementId":"lamp"', '"elementId":"missing"', "$.elements[4].endBinding.elementId:"],
  ["a file attachment", '"files":{}', '"files":{"picture":{}}', "$.files:"],
  ["a font other than Excalifont", '"fontFamily":5', '"fontFamily":99', "$.elements[1].fontFamily:"],
  ["an infinite coordinate", '"x":0', '"x":1e500', "$.elements[0].x:"],
])("rejects %s instead of accepting a generic JSON object as a scene", async (_, before, after, path) => {
  const directory = mkdtempSync(join(tmpdir(), "manus-excalidraw-"));
  try {
    const report = join(directory, "lamp.html");
    const brief = await fixture.text();
    expect(brief).toContain(before);
    await Bun.write(report, brief.replace(before, after));
    const run = Bun.spawnSync([process.execPath, cli, "validate", report]);
    expect(run.exitCode).toBe(1);
    expect(run.stderr.toString()).toContain("Excalidraw scene " + path);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("serves the native picture and exact scene attachment instead of exposing only diagram source text", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-excalidraw-"));
  try {
    await Bun.write(join(directory, "lamp.html"), fixture);
    await withBoard(directory, async (base) => {
      const response = await fetch(new URL("/reports/lamp-excalidraw/1", base));
      expect(response.status).toBe(200);
      const page = await response.text();
      expect(page).toContain('alt="Desk lamp timer"');
      expect(page).toContain("When the timer expires, it switches off the lamp.");
      expect(page).toContain("View full size");
      expect(page).not.toContain("<script");
      const url = page.match(/<img src="(\/diagrams\/[^"]+)"/)?.[1];
      if (url === undefined) throw new Error("Expected an SVG image.");
      const drawing = await fetch(new URL(url, base));
      expect(drawing.headers.get("content-type")).toStartWith("image/svg+xml");
      checkLampPicture(await drawing.text());
      const scene = await fetch(new URL("/reports/lamp-excalidraw/1/scenes/lamp-excalidraw-v1-body-1.excalidraw", base));
      expect(scene.headers.get("content-disposition")).toBe('attachment; filename="lamp-excalidraw-v1-body-1.excalidraw"');
      expect(await scene.text()).toBe(lampScene(await fixture.text()));
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("fits the widest example without a horizontal diagram scroller at phone and desktop widths", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-wide-diagram-"));
  try {
    copyFileSync(fileURLToPath(new URL("../../examples/review.json", import.meta.url)), join(directory, "review.json"));
    await withBoard(directory, async (base) => {
      const browser = await chromium.launch({ channel: "chrome" });
      try {
        for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
          const context = await browser.newContext({
            viewport, isMobile: viewport.width === 390, hasTouch: viewport.width === 390,
            deviceScaleFactor: viewport.width === 390 ? 3 : 1, colorScheme: "light",
          });
          try {
            const page = await context.newPage();
            expect((await page.goto(new URL("/reports/empty-list-review/1", base).href))?.status()).toBe(200);
            const picture = page.getByRole("img", { name: "Empty list change scope" });
            expect(await picture.evaluate((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)).toBe(true);
            const dimensions = await picture.evaluate((image) => {
              const region = image.parentElement;
              if (!region) throw new Error("Diagram region is missing.");
              return { content: region.scrollWidth, available: region.clientWidth, image: image.getBoundingClientRect().width };
            });
            expect(dimensions.content).toBeLessThanOrEqual(dimensions.available);
            expect(dimensions.image).toBeGreaterThan(0);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
            expect(await page.getByRole("link", { name: "View full size" }).getAttribute("href")).toStartWith("/diagrams/");
            expect(await page.getByRole("region", { name: "Empty list change scope diagram" }).count()).toBe(0);
            if (process.env.GITHUB_ACTIONS === "true") {
              const artifacts = fileURLToPath(new URL("../../artifacts/", import.meta.url));
              mkdirSync(artifacts, { recursive: true });
              await page.screenshot({ path: join(artifacts, `wide-diagram-${viewport.width}.png`) });
            }
          } finally {
            await context.close();
          }
        }
      } finally {
        await browser.close();
      }
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);

function checkLampPicture(drawing: string): void {
  expect(drawing).toContain(">Timer expires</text>");
  expect(drawing).toContain(">Lamp turns off</text>");
  expect(drawing).toContain("src:url(data:font/woff2;base64,");
  expect(drawing).not.toContain("<script");
  expect(drawing).not.toMatch(/https?:\/\/(?!www\.w3\.org\/)/);
}

test("keeps a wide Excalidraw export in a scroll region instead of shrinking it or linking to the board", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-excalidraw-"));
  try {
    const input = join(directory, "reports");
    const output = join(directory, "offline.html");
    const wideBrief = (await fixture.text()).replace('"width":230', '"width":1200');
    await Bun.write(join(input, "lamp.html"), wideBrief);
    const run = Bun.spawnSync([process.execPath, cli, "export", "lamp-excalidraw", input, "--out", output]);
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    const page = await Bun.file(output).text();
    const svg = page.match(/<img src="data:image\/svg\+xml;charset=utf-8,([^"]+)"/)?.[1];
    if (svg === undefined) throw new Error("Expected an inline SVG image.");
    const drawing = decodeURIComponent(svg);
    checkLampPicture(drawing);
    const picture = new JSDOM(drawing, { contentType: "image/svg+xml" }).window.document.documentElement;
    expect(Number(picture.getAttribute("width"))).toBeGreaterThan(1200);
    const pageDocument = new JSDOM(page).window.document;
    const region = pageDocument.querySelector("figure img")?.parentElement;
    expect(region?.classList.contains("diagram-picture")).toBe(true);
    expect(region?.getAttribute("role")).toBe("region");
    expect(region?.getAttribute("aria-label")).toBe("Desk lamp timer diagram");
    expect(region?.getAttribute("tabindex")).toBe("0");
    const scene = page.match(/href="data:application\/json;base64,([^"]+)" download="lamp-excalidraw-v1-body-1.excalidraw"/)?.[1];
    if (scene === undefined) throw new Error("Expected an inline scene attachment.");
    expect(Buffer.from(scene, "base64").toString()).toBe(lampScene(wideBrief));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

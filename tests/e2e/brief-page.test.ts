import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { withBoard } from "./support/board.ts";

test("opens with bold decision theses and a loaded picture instead of the goal card or detail", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-brief-page-"));
  try {
    const example = fileURLToPath(new URL("../../examples/briefs/export-retry.html", import.meta.url));
    copyFileSync(example, join(directory, "export-retry.html"));
    await withBoard(directory, async (base) => {
      const browser = await chromium.launch({ channel: "chrome" });
      try {
        const page = await browser.newPage({ colorScheme: "light" });
        const url = new URL("/reports/export-retry/1", base).href;
        for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
          await page.setViewportSize(viewport);
          expect((await page.goto(url))?.status()).toBe(200);
          const context = page.getByRole("region", { name: "Decision context" });
          const accents = await context.locator("li").evaluateAll((items) => items.map((item) => {
            const accent = item.querySelector("strong");
            return {
              text: accent?.textContent,
              bolder: accent !== null && Number(getComputedStyle(accent).fontWeight) > Number(getComputedStyle(item).fontWeight),
            };
          }));
          expect(accents).toEqual([{ text: "Network drops", bolder: true }, { text: "Keeping filters", bolder: true }]);
          const picture = page.getByRole("img", { name: "A failed download keeps its filters" });
          expect(await picture.evaluate((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)).toBe(true);
          const contextBox = await context.boundingBox();
          const pictureBox = await picture.boundingBox();
          const goalBox = await page.getByRole("heading", { name: "Goal and expected result" }).boundingBox();
          const detailBox = await page.getByRole("heading", { name: "What to check" }).boundingBox();
          if (!contextBox || !pictureBox || !goalBox || !detailBox) throw new Error("The report opening, goal, or detail did not appear.");
          expect(contextBox.y + contextBox.height).toBeLessThan(pictureBox.y);
          expect(pictureBox.y + pictureBox.height).toBeLessThan(goalBox.y);
          expect(pictureBox.y + pictureBox.height).toBeLessThan(viewport.height);
          expect(pictureBox.y + pictureBox.height).toBeLessThan(detailBox.y);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
          if (process.env.GITHUB_ACTIONS === "true") {
            const artifacts = fileURLToPath(new URL("../../artifacts/", import.meta.url));
            mkdirSync(artifacts, { recursive: true });
            await page.screenshot({ path: join(artifacts, `export-retry-${viewport.width}.png`) });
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

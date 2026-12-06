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
          const tableBox = await page.getByRole("table", { name: "What Retry sends" }).boundingBox();
          if (!contextBox || !pictureBox || !goalBox || !tableBox) throw new Error("The report opening, comparison, or goal did not appear.");
          expect(contextBox.y + contextBox.height).toBeLessThan(pictureBox.y);
          expect(pictureBox.y + pictureBox.height).toBeLessThan(goalBox.y);
          expect(pictureBox.y + pictureBox.height).toBeLessThan(viewport.height);
          expect(pictureBox.y + pictureBox.height).toBeLessThan(tableBox.y);
          expect(tableBox.y + tableBox.height).toBeLessThan(goalBox.y);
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

test("opens collapsed evidence from a table or diagram instead of dropping its citation", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-brief-proof-"));
  try {
    const fixture = fileURLToPath(new URL("../fixtures/malformed-quota-resets.html", import.meta.url));
    copyFileSync(fixture, join(directory, "report.html"));
    await withBoard(directory, async (base) => {
      const browser = await chromium.launch({ channel: "chrome" });
      try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        await page.goto(new URL("/reports/malformed-quota-resets/1", base).href);
        const disclosure = page.locator('article details:has(> summary > h2:text-is("Evidence and checks"))');
        const target = page.locator("#evidence-collector-replay");
        const marker = page.getByRole("link", { name: "Evidence 1", exact: true });
        expect(await disclosure.evaluate((details) => details.hasAttribute("open"))).toBe(false);
        expect(await page.getByRole("heading", { name: "Verification steps" }).count()).toBe(0);
        const citedCell = page.getByRole("cell").filter({ has: marker });
        expect(await citedCell.textContent()).toBe("Rejects the read[1]");
        expect(await citedCell.getByRole("link", { name: "Rejects the read", exact: true }).count()).toBe(0);
        expect(await marker.textContent()).toBe("[1]");
        await marker.press("Enter");
        await target.waitFor({ state: "visible" });
        expect(new URL(page.url()).hash).toBe("#evidence-collector-replay");
        expect(await target.evaluate((record) => record === document.activeElement)).toBe(true);
        expect(await target.textContent()).toContain("Malformed absolute quota resets, Verification");
        expect(await disclosure.getByRole("heading", { name: "Verification steps" }).isVisible()).toBe(true);
        const figure = page.locator("figure").filter({ has: page.getByRole("img", { name: "Proposed reset fallback" }) });
        await figure.getByRole("link", { name: "Evidence 2", exact: true }).press("Enter");
        const citedRecord = page.locator("#evidence-reader-replay");
        await citedRecord.waitFor({ state: "visible" });
        expect(new URL(page.url()).hash).toBe("#evidence-reader-replay");
        expect(await citedRecord.evaluate((record) => record === document.activeElement)).toBe(true);
      } finally {
        await browser.close();
      }
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);

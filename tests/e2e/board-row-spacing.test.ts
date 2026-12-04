import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Locator, type Page } from "playwright-core";
import choice from "../../examples/option-choice.json";
import type { SentNote } from "../../src/notes.ts";
import { withBoard } from "./support/board.ts";

async function expectSeparated(first: Locator, second: Locator) {
  const left = await first.boundingBox();
  const right = await second.boundingBox();
  if (!left || !right) throw new Error("The row's badges or summary link did not appear.");
  const separation = Math.max(
    right.x - left.x - left.width,
    left.x - right.x - right.width,
    right.y - left.y - left.height,
    left.y - right.y - right.height,
  );
  expect(separation).toBeGreaterThan(0);
}

type Case = { id: string; superseded: boolean; receipt: "none" | "sent" | "answered" };

async function expectRowSpaced(page: Page, { id, superseded, receipt }: Case) {
  const row = page.getByRole("listitem").filter({
    has: page.locator(`a[href="/reports/${id}/1"]`),
  });
  const progress = row.getByText(receipt === "answered" ? "1 of 1 answered" : "0 of 1 answered", { exact: true });
  expect(await progress.count()).toBe(1);
  if (receipt === "answered") {
    await expectSeparated(row.getByText("Completed", { exact: true }), progress);
  }
  if (superseded || receipt === "none") {
    await expectSeparated(row.getByText(superseded ? "Superseded" : "Needs your decision", { exact: true }), progress);
  }
  if (superseded) {
    await expectSeparated(progress, row.getByRole("link", { name: "Open version 2" }));
  }
  if (receipt === "sent") {
    await expectSeparated(progress, row.getByText("Waiting for agent replies", { exact: true }));
  }
}

test("separates row badges and revision links instead of joining their edges", async () => {
  const directory = mkdtempSync(join(process.cwd(), ".board-row-spacing-"));
  const cases = [
    { id: "pending", superseded: false, receipt: "none" },
    { id: "old-pending", superseded: true, receipt: "none" },
    { id: "old-answered", superseded: true, receipt: "answered" },
    { id: "answered", superseded: false, receipt: "answered" },
    { id: "awaiting", superseded: false, receipt: "sent" },
  ] as const;
  const notes: Record<string, SentNote> = {};
  try {
    for (const { id, superseded, receipt } of cases) {
      const report = { ...choice, reportId: id, diagrams: [] };
      writeFileSync(join(directory, id + ".json"), JSON.stringify(report));
      if (superseded) {
        writeFileSync(join(directory, id + "-2.json"), JSON.stringify({ ...report, version: 2 }));
      }
      if (receipt !== "none") {
        notes[id] = {
          state: "sent", noteId: id, idempotencyKey: id, reportId: id, version: 1,
          target: { kind: "decision", questionId: "question" }, questionId: "question",
          options: choice.options.map(({ optionId, label, result }) => ({ optionId, label, result })),
          selectedOptionId: "retry", text: "", sentAt: "2026-01-01T10:00:00Z",
          ...(receipt === "answered" ? {
            answer: { text: "The retry button will be added.", answeredAt: "2026-01-01T11:00:00Z" },
          } : {}),
        };
      }
    }
    mkdirSync(join(directory, ".manus-notes"));
    writeFileSync(join(directory, ".manus-notes", "notes.json"), JSON.stringify({ notes }));
    await withBoard(directory, async (base) => {
      const browser = await chromium.launch({ channel: "chrome" });
      try {
        const page = await browser.newPage({ colorScheme: "light" });
        for (const width of [1280, 390, 320]) {
          await page.setViewportSize({ width, height: 900 });
          expect((await page.goto(base.href))?.status()).toBe(200);
          for (const entry of cases) await expectRowSpaced(page, entry);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        }
      } finally {
        await browser.close();
      }
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);

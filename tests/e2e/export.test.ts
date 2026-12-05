import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { lampOutline, lampContextHtml, lampDiagramHtml } from "../fixtures/lamp-brief.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright-core";
import choice from "../../examples/option-choice.json";
import decision from "../../examples/decision.json";
import research from "../../examples/research.json";
import retryRelease from "../../examples/retry-release.json";
import review from "../../examples/review.json";
import status from "../../examples/status.json";
import visualReview from "../../examples/visual-review.json";

const cli = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
const newline = String.fromCharCode(10);

function runExport(reportId: string, directory: string, out: string) {
  const proc = Bun.spawnSync([process.execPath, cli, "export", reportId, directory, "--out", out], { stderr: "pipe", stdout: "pipe" });
  return { code: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

function copyOutside(directory: string, name: string): string {
  const copies = join(directory, "copies");
  mkdirSync(copies, { recursive: true });
  return join(copies, name);
}

function reviewedChoice(version: number) {
  const basis = choice.recommendation.basis;
  return {
    ...choice,
    version,
    subject: version === 1 ? choice.subject : choice.subject + " (revised)",
    claims: choice.claims.map((claim) => ({
      ...claim,
      kind: "observation",
      checkStatus: "checked",
      evidenceIds: ["filter-run"],
    })),
    evidence: [{
      evidenceId: "filter-run",
      kind: "artifact",
      source: "Screenshot of the export window after the retry.",
      excerpt: basis,
      artifactVersion: "2.4.2",
      environment: "Demo install with the control set.",
      observedAt: "2026-01-01T09:00:00Z",
    }],
    diagrams: [{
      diagramId: "timer-flow",
      notation: "mermaid",
      source: "flowchart LR; Timer --> Lamp",
      title: "Timer flow",
      description: "The timer turns off the lamp.",
      evidenceIds: ["filter-run"],
    }],
  };
}

function decidedChoice(version: number) {
  return { ...decision, report: { reportId: "csv-retry", version } };
}

test("writes the current revision instead of the revision the directory lists first", () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-export-"));
  try {
    writeFileSync(join(directory, "v1.json"), JSON.stringify(reviewedChoice(1)));
    writeFileSync(join(directory, "v2.json"), JSON.stringify(reviewedChoice(2)));
    writeFileSync(join(directory, "decision.json"), JSON.stringify(decidedChoice(2)));
    const out = copyOutside(directory, "current.html");
    const first = runExport("csv-retry", directory, out);
    expect(first.code).toBe(0);
    expect(runExport("csv-retry", directory, out).code).toBe(0);
    const page = readFileSync(out, "utf8");
    expect(page).toContain("(revised)");
    expect(page).toContain("Version 2");
    expect(page).toContain("Decided by");
    expect(page).toContain("id=\"decisions\"");
    expect(page).toContain('http-equiv="Content-Security-Policy"');
    expect(page).not.toContain("/board.css");
    expect(first.stdout).toContain("version 2");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test.each([
  ["research", "csv-export", research],
  ["option-choice", "csv-retry", choice],
  ["retry-release", "retry-release", retryRelease],
  ["review", "empty-list-review", review],
  ["status", "invoice-fixture", status],
  ["visual-review", "invoice-card", visualReview],
] as const)("exports the %s report instead of supporting only some report types", (_kind, reportId, sample) => {
  const directory = mkdtempSync(join(tmpdir(), "manus-export-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(sample));
    const out = copyOutside(directory, "copy.html");
    expect(runExport(reportId, directory, out).code).toBe(0);
    const page = readFileSync(out, "utf8");
    expect(page).toContain('http-equiv="Content-Security-Policy"');
    expect(page).toContain("default-src 'none'");
    expect(page).not.toContain("<script");
    expect(page).not.toContain('href="/');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("exports a brief with its body table and question instead of only JSON reports", () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-export-"));
  try {
    const records = {
      schemaVersion: 1,
      type: "brief",
      reportId: "desk-light",
      version: 1,
      reportedAt: "2026-01-01T09:00:00Z",
      subject: "Desk light",
      ...lampOutline,
      scope: "Window desk",
      conclusion: "Keep the new lamp.",
      author: { kind: "agent", name: "Desk agent" },
      nextStep: null,
      limits: [],
      claims: [],
      evidence: [],
      questions: [{
        questionId: "bulb",
        question: "Which bulb stays?",
        options: [
          { optionId: "warm", label: "Warm", result: "Softer light." },
          { optionId: "cool", label: "Cool", result: "Brighter desk." },
        ],
        recommendation: { optionId: "warm", basis: "Softer light rests eyes." },
      }],
    };
    const table = "<table><caption>Desk</caption><thead><tr><th>Light</th><th>Result</th></tr></thead>" +
      "<tbody><tr><td>Warm</td><td>Soft</td></tr></tbody></table>";
    const source = "---" + newline + JSON.stringify(records) + newline + "---" + newline +
      lampContextHtml + lampDiagramHtml + "<section><h2>Lamp</h2>" + table + "</section>" + newline;
    writeFileSync(join(directory, "desk.html"), source);
    const out = copyOutside(directory, "copy.html");
    expect(runExport("desk-light", directory, out).code).toBe(0);
    const page = readFileSync(out, "utf8");
    expect(page).toContain('id="questions"');
    expect(page).toContain("Which bulb stays?");
    expect(page).toContain("<table");
    expect(page).not.toContain("<script");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("refuses an unknown report instead of writing an empty copy", () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-export-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    const result = runExport("missing-report", directory, copyOutside(directory, "copy.html"));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Unknown report "missing-report"');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("refuses an output that names a report it reads instead of overwriting the source", () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-export-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    const result = runExport("csv-retry", directory, join(directory, "report.json"));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("sits among the reports");
    expect(readFileSync(join(directory, "report.json"), "utf8")).toContain("csv-retry");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("refuses an unparsed draft as output instead of overwriting it", () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-export-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    writeFileSync(join(directory, "draft.json"), "{ half written");
    const result = runExport("csv-retry", directory, join(directory, "draft.json"));
    expect(result.code).toBe(1);
    expect(readFileSync(join(directory, "draft.json"), "utf8")).toBe("{ half written");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("refuses a copy beside the reports instead of leaving a file that stops the board", () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-export-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    const result = runExport("csv-retry", directory, join(directory, "copy.html"));
    expect(result.code).toBe(1);
    expect(existsSync(join(directory, "copy.html"))).toBe(false);
    const render = Bun.spawnSync([process.execPath, cli, "render", directory], { stderr: "pipe", stdout: "pipe" });
    expect(render.exitCode).toBe(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("names the missing output instead of writing to a default path", () => {
  const result = Bun.spawnSync([process.execPath, cli, "export", "csv-retry"], { stderr: "pipe", stdout: "pipe" });
  expect(result.exitCode).toBe(2);
  expect(result.stderr.toString()).toContain("Usage: manus export <reportId> [dir] --out <file>");
});

let browser: Browser | undefined;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
}, 60000);

afterAll(async () => {
  await browser?.close();
});

test("opens the exported copy with the network blocked instead of depending on the board", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-export-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(reviewedChoice(1)));
    writeFileSync(join(directory, "decision.json"), JSON.stringify(decidedChoice(1)));
    const out = copyOutside(directory, "copy.html");
    expect(runExport("csv-retry", directory, out).code).toBe(0);
    if (!browser) throw new Error("The browser did not start.");
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 800 } });
      try {
        const blocked: string[] = [];
        await context.route(/^https?:\/\//, (route) => {
          blocked.push(route.request().url());
          return route.abort();
        });
        const seen: string[] = [];
        const page = await context.newPage();
        page.on("request", (request) => seen.push(request.url()));
        await page.goto(pathToFileURL(out).href, { waitUntil: "load" });
        expect(blocked).toEqual([]);
        expect(seen.every((url) => url.startsWith("file:") || url.startsWith("data:"))).toBe(true);
        for (const section of ["details", "diagrams", "decisions", "claims"]) {
          expect(await page.locator(`section[aria-labelledby="${section}"]`).count()).toBe(1);
        }
        expect(await page.locator("details > summary > h2:text-is('Evidence and checks')").count()).toBe(1);
        expect(await page.locator("details > #evidence").count()).toBe(1);
        expect(await page.locator('section[aria-labelledby="details"] table').count()).toBeGreaterThan(0);
        const images = page.locator('section[aria-labelledby="diagrams"] img');
        expect(await images.count()).toBe(1);
        expect(await images.first().getAttribute("src")).toStartWith("data:image/svg+xml");
        expect(await page.evaluate(() =>
          [...document.images].every((image) => image.complete && image.naturalWidth > 0))).toBe(true);
        expect(await page.locator('section[aria-labelledby="decisions"]').getByText("Decided by").count()).toBeGreaterThan(0);
        expect(await page.evaluate(() =>
          document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? ""))
          .toContain("default-src 'none'");
        expect(await page.evaluate(() => document.scripts.length)).toBe(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      } finally {
        await context.close();
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 90000);

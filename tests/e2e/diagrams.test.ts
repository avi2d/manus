import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import status from "../../examples/status.json";
import { lampOutline, lampContextHtml, lampDiagramHtml } from "../fixtures/lamp-brief.ts";

const cli = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
const newline = String.fromCharCode(10);
const flow = "flowchart LR" + newline + " Timer[Timer] --> Lamp[Lamp]";
const broken = "not mermaid at all((((";

function timerJson(diagrams: unknown): string {
  return JSON.stringify({ ...status, reportId: "timer", version: 1, diagrams });
}

function lampDiagrams() {
  return [{ diagramId: "flow", notation: "mermaid", source: flow, title: "Timer circuit", description: "The timer switches the lamp." }];
}

function brokenDiagrams() {
  return [...lampDiagrams(),
    { diagramId: "broken", notation: "mermaid", source: broken, title: "Broken", description: "A broken diagram." },
  ];
}

function diagramFiles(directory: string): string[] {
  return readdirSync(directory).filter((name) => name.includes(".diagram."));
}

function startBoard(directory: string) {
  return Bun.spawn([process.execPath, cli, "serve", directory, "--port", "0"], { stdout: "pipe", stderr: "pipe" });
}

async function firstLine(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("The board exited without printing its URL.");
      text += decoder.decode(chunk.value, { stream: true });
      const end = text.indexOf(newline);
      if (end >= 0) return text.slice(0, end);
    }
  } finally {
    reader.releaseLock();
  }
}

async function withBoard<T>(directory: string, check: (base: URL) => Promise<T>): Promise<T> {
  const server = startBoard(directory);
  try {
    const base = new URL(await firstLine(server.stdout));
    expect(base.hostname).toBe("127.0.0.1");
    return await check(base);
  } finally {
    server.kill();
    await server.exited;
  }
}

async function html(base: URL, path: string): Promise<string> {
  const response = await fetch(new URL(path, base));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toStartWith("text/html");
  return response.text();
}

test("draws a stored Mermaid report instead of dropping it from the board", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    writeFileSync(join(directory, "timer.json"), timerJson(lampDiagrams()));
    await withBoard(directory, async (base) => {
      const page = await html(base, "/reports/timer/1");
      expect(page).toContain("<figure");
      expect(page).toContain(`id="diagram-flow"`);
      expect(page).toContain("The timer switches the lamp.");
      expect(page).toMatch(/<summary[^>]*>Source<\/summary>/);
      expect(page).toContain("flowchart LR");
      const image = page.match(/\/diagrams\/[^"]+/)?.[0];
      expect(image?.endsWith(".svg")).toBe(true);
      expect(page).toContain(`<img src="${image ?? ""}"`);
      expect(page).toContain(`alt="Timer circuit"`);
      expect(page).toContain(`aria-label="Timer circuit diagram"`);
      const drawing = await fetch(new URL(image ?? "", base));
      expect(drawing.status).toBe(200);
      expect(drawing.headers.get("content-type")).toStartWith("image/svg+xml");
      const svg = await drawing.text();
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).toContain(">Timer</");
      expect(svg).toContain(">Lamp</");
      expect(svg).not.toContain("<script");
      expect(svg).not.toContain("https://");
      expect(diagramFiles(directory)).toHaveLength(1);
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("scrolls a wide stored Mermaid diagram inside its figure on a phone instead of shrinking it", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  const steps = ["Request", "Validate", "Authorize", "Reserve", "Charge", "Fulfil", "Notify", "Archive"];
  const chain = "flowchart LR" + newline + " " + steps.map((step) => step + "[" + step + " step]").join(" --> ");
  try {
    writeFileSync(join(directory, "timer.json"), timerJson([
      { diagramId: "chain", notation: "mermaid", source: chain, title: "Order chain", description: "Each step hands off to the next." },
    ]));
    await withBoard(directory, async (base) => {
      const browser = await chromium.launch({ channel: "chrome" });
      try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
        try {
          const page = await context.newPage();
          expect((await page.goto(new URL("/reports/timer/1", base).href))?.status()).toBe(200);
          const region = page.getByRole("region", { name: "Order chain diagram" });
          expect(await region.getAttribute("tabindex")).toBe("0");
          const picture = region.getByRole("img", { name: "Order chain" });
          expect(await picture.evaluate((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)).toBe(true);
          const dimensions = await region.evaluate((element) => ({ content: element.scrollWidth, available: element.clientWidth }));
          expect(dimensions.content).toBeGreaterThan(dimensions.available);
          await region.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
          expect(await region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
          expect(await page.getByRole("link", { name: "View full size" }).count()).toBe(0);
        } finally {
          await context.close();
        }
      } finally {
        await browser.close();
      }
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);

test("names the broken diagram on the page instead of refusing the board", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    writeFileSync(join(directory, "timer.json"), timerJson(brokenDiagrams()));
    await withBoard(directory, async (base) => {
      const page = await html(base, "/reports/timer/1");
      expect(page).toContain(`<img src="/diagrams/`);
      expect(page).toContain(`role="alert"`);
      expect(page).toContain("broken");
      expect(page).toContain("did not render:");
      expect(page).toContain("No diagram type detected");
      await html(base, "/");
      expect(diagramFiles(directory)).toHaveLength(1);
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("writes diagram files when rendering a directory instead of serving it", () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-render-"));
  try {
    writeFileSync(join(directory, "timer.json"), timerJson(lampDiagrams()));
    const first = Bun.spawnSync([process.execPath, cli, "render", directory]);
    expect(first.exitCode).toBe(0);
    expect(first.stderr.toString()).toBe("");
    expect(diagramFiles(directory)).toHaveLength(1);
    const second = Bun.spawnSync([process.execPath, cli, "render", directory]);
    expect(second.exitCode).toBe(0);
    expect(second.stdout.toString()).toContain("up to date");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("exits nonzero and names the broken diagram instead of writing it", () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-render-"));
  try {
    writeFileSync(join(directory, "timer.json"), timerJson([{ diagramId: "broken", notation: "mermaid", source: broken, title: "Broken", description: "A broken diagram." }]));
    const result = Bun.spawnSync([process.execPath, cli, "render", directory]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain(`timer.json: diagram "broken" did not render:`);
    expect(diagramFiles(directory)).toHaveLength(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function briefWithDiagram(): string {
  const records = {
    ...lampOutline,
    schemaVersion: 1, type: "brief", reportId: "desk-brief", version: 1, reportedAt: "2026-01-01T09:00:00Z", subject: "Desk light", scope: "Window desk",
    conclusion: "Keep the lamp.", author: { kind: "agent", name: "Desk agent" }, nextStep: null,
    limits: [], claims: [], evidence: [], questions: [],
  };
  const body = `${lampContextHtml}<section><h2>Timer</h2>${lampDiagramHtml}</section>`;
  return `---\n${JSON.stringify(records)}\n---\n${body}\n`;
}

test("draws the first body diagram after the theses instead of burying it in a later section", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    writeFileSync(join(directory, "desk.html"), briefWithDiagram());
    await withBoard(directory, async (base) => {
      const page = await html(base, "/reports/desk-brief/1");
      const image = page.match(/\/diagrams\/[^"]+/)?.[0];
      expect(image?.endsWith(".svg")).toBe(true);
      const picture = page.indexOf(`alt="Timer flow"`);
      expect(page.indexOf(lampContextHtml)).toBeGreaterThan(-1);
      expect(picture).toBeGreaterThan(page.indexOf(lampContextHtml));
      expect(page).not.toContain("<h3>Timer</h3>");
      expect(page).not.toContain('class="report-body markdown"');
      expect(page.match(/alt="Timer flow"/g)).toHaveLength(1);
      const drawing = await fetch(new URL(image ?? "", base));
      expect(drawing.status).toBe(200);
      const svg = await drawing.text();
      expect(svg).toContain(">Timer</text>");
      expect(svg).not.toContain("<script");
      expect(diagramFiles(directory)).toEqual([expect.stringMatching(/^desk\.diagram\.body-1\.1\.[0-9a-f]{16}\.svg$/)]);
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("draws brief body diagrams when rendering a directory instead of skipping briefs", () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-render-"));
  try {
    writeFileSync(join(directory, "desk.html"), briefWithDiagram());
    const result = Bun.spawnSync([process.execPath, cli, "render", directory]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain("Rendered 1 diagram(s)");
    expect(diagramFiles(directory)).toHaveLength(1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

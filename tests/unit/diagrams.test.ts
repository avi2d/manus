import { expect, test } from "bun:test";
import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { Effect } from "effect";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import status from "../../examples/status.json";
import type { LegacyReport } from "../../src/board.ts";
import {
  DiagramRenderError,
  DiagramStoreError,
  type DiagramFailure,
  diagramFileName,
  diagramReportKey,
  ensureDiagrams,
  diagramHash,
  renderDiagram,
} from "../../src/diagrams.ts";
import { sanitizeSvg } from "../../src/diagram-sanitize.ts";
import { decodeStoredDocumentJson } from "../../src/schema.ts";

const newline = String.fromCharCode(10);
const flow = "flowchart LR" + newline + " Timer[Timer] --> Lamp[Lamp]";
const broken = "not mermaid at all((((";

async function lampReport(diagrams: unknown): Promise<LegacyReport> {
  const decoded = await Effect.runPromise(decodeStoredDocumentJson(JSON.stringify({ ...status, diagrams })));
  if (decoded.type === "decision") throw new Error("Expected a report fixture.");
  return decoded;
}

function lampDiagrams() {
  return [{ diagramId: "flow", notation: "mermaid", source: flow, title: "Timer circuit", description: "The timer switches the lamp." }];
}

async function ensured(directory: string, file: string, report: LegacyReport) {
  writeFileSync(join(directory, file), JSON.stringify({ ...status, diagrams: report.diagrams }));
  return Effect.runPromise(ensureDiagrams({ directory, documents: [{ file, report }] }).pipe(
    Effect.provide([BunFileSystem.layer, BunPath.layer]),
  ));
}

test("drops script elements instead of rendering their text", () => {
  const svg = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>`);
  expect(svg).not.toContain("script");
  expect(svg).toContain("<rect");
});

test("drops event handlers and remote links instead of passing them through", () => {
  const svg = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><text onclick="evil()">Tap</text></a></svg>`);
  expect(svg).not.toContain("onclick");
  expect(svg).not.toContain("javascript:");
  expect(svg).toContain("Tap");
});

test("drops foreignObject husks instead of embedding HTML", () => {
  const svg = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject><rect width="1"/></svg>`);
  expect(svg).not.toContain("foreignObject");
  expect(svg).toContain("<rect");
});

test("drops remote paint references while keeping local ones", () => {
  const svg = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(#g)" width="1"/><rect fill="url(http://evil/x.svg#g)" width="1"/></svg>`);
  expect(svg).toContain(`fill="url(#g)"`);
  expect(svg).not.toContain("http://evil");
});

test.each([
  ["protocol-relative", "url(//evil.example/a)"],
  ["CSS-escaped scheme", "url(\\68ttp://evil.example/x)"],
  ["quoted remote", "url('https://evil.example/x')"],
  ["image-set", "image-set('https://evil.example/x' 1x)"],
])("drops a %s paint reference instead of passing it through", (_kind, value) => {
  const svg = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><style>.a { fill: ${value}; } .b { fill: url(#g); }</style><rect style="fill:${value}" fill="${value}" width="1"/><g style="fill:url(#g)"/></svg>`);
  expect(svg).not.toContain("evil.example");
  expect(svg).toContain("fill: url(#g)");
});

test("drops a remote reference inside keyframes instead of keeping the frame", () => {
  const svg = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><style>@keyframes dash { from { fill: url(//evil.example/a); stroke-dashoffset: 10; } to { stroke-dashoffset: 0; } }</style></svg>`);
  expect(svg).not.toContain("evil.example");
  expect(svg).toContain("stroke-dashoffset: 0");
});

test("scrubs remote imports from embedded styles instead of keeping the sheet whole", () => {
  const svg = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><style>@import url("http://evil/x.css"); .a { fill: red; width: expression(alert(1)); }</style><rect class="a"/></svg>`);
  expect(svg).not.toContain("@import");
  expect(svg).not.toContain("expression");
  expect(svg).toContain("fill: red");
});

test("keeps safe transforms while dropping malformed ones", () => {
  const kept = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><g transform="translate(10, 20)"><rect width="1"/></g></svg>`);
  expect(kept).toContain(`transform="translate(10, 20)"`);
  const dropped = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><g transform="translate(10,20))" onload="evil()"><rect width="1"/></g></svg>`);
  expect(dropped).not.toContain("transform=");
  expect(dropped).not.toContain("onload");
});

test("wraps bare shapes in a labeled svg root instead of returning fragments", () => {
  const svg = sanitizeSvg(`<rect width="10" height="10"/>`);
  expect(svg.startsWith("<svg")).toBe(true);
  expect(svg).toContain(`xmlns="http://www.w3.org/2000/svg"`);
});

test("gives the cleaned picture its viewBox width instead of a full width", () => {
  const svg = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 200 100"><rect width="10" height="10"/></svg>`);
  expect(svg).toContain(`width="200"`);
  expect(svg).not.toContain("100%");
});

test("hashes diagram sources to sixteen hex characters", () => {
  const first = diagramHash(flow, "mermaid");
  expect(first).toMatch(/^[0-9a-f]{16}$/);
  expect(diagramHash(flow, "mermaid")).toBe(first);
  expect(diagramHash(flow + " ", "mermaid")).not.toBe(first);
});

test("names diagram files by report stem and diagram instead of keeping the json extension", () => {
  expect(diagramFileName("timer.json", "flow", flow, "mermaid")).toBe("timer.diagram.flow." + diagramHash(flow, "mermaid") + ".svg");
  expect(diagramFileName("lamp.report.json", "body-0", flow, "mermaid")).toBe("lamp.report.diagram.body-0." + diagramHash(flow, "mermaid") + ".svg");
});

test("does not name a picture by its source alone, so a new converter redraws it", () => {
  const sourceOnly = new Bun.CryptoHasher("sha256").update(flow).digest("hex").slice(0, 16);
  expect(diagramHash(flow, "mermaid")).not.toBe(sourceOnly);
});

function visibleText(svg: string): string[] {
  const texts = [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(([, inner = ""]) => inner.replace(/<[^>]+>/g, ""));
  return texts.map((text) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim());
}

function viewBox(svg: string): { readonly width: number; readonly height: number } {
  const [, , width = "NaN", height = "NaN"] = (/viewBox="([^"]*)"/.exec(svg)?.[1] ?? "").split(/\s+/);
  return { width: Number(width), height: Number(height) };
}

const labelled = [
  ["flowchart", flow, ["Timer", "Lamp"]],
  ["classDiagram", "classDiagram" + newline + " class Dog" + newline + " Animal <|-- Dog", ["Dog", "Animal"]],
  ["stateDiagram", "stateDiagram-v2" + newline + " [*] --> Idle" + newline + " Idle --> Running : start", ["Idle", "Running", "start"]],
  ["sequenceDiagram", "sequenceDiagram" + newline + " Alice->>Bob: Hello", ["Alice", "Bob", "Hello"]],
  ["C4Context", "C4Context" + newline + " Person(user, \"Customer\")" + newline + " System(shop, \"Shop\")" + newline + " Rel(user, shop, \"Buys\")", ["Customer", "Shop", "Buys"]],
] as const;

test.each(labelled)("draws each %s source label as visible text instead of dropping it with the HTML label", async (_kind, source, labels) => {
  const svg = await Effect.runPromise(renderDiagram("labels", source));
  const texts = visibleText(svg);
  for (const label of labels) expect(texts).toContain(label);
  expect(svg).not.toContain("<script");
  expect(svg).not.toContain("foreignObject");
});

test.each(labelled)("sizes the %s picture to its few nodes instead of a strip as wide as its style sheet", async (_kind, source, labels) => {
  const svg = await Effect.runPromise(renderDiagram("size", source));
  const { width, height } = viewBox(svg);
  const span = labels.length * 200;
  expect(width).toBeGreaterThan(40);
  expect(height).toBeGreaterThan(40);
  expect(width).toBeLessThan(span * 3);
  expect(height).toBeLessThan(span * 3);
});

test("sizes the gantt picture with positive dimensions instead of drawing a blank chart", async () => {
  const source = "gantt" + newline + " dateFormat YYYY-MM-DD" + newline + " section S" + newline + " Task :a1, 2024-01-01, 30d";
  const svg = await Effect.runPromise(renderDiagram("gantt", source));
  const { width, height } = viewBox(svg);
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
});

test("drops a remote reference smuggled in through a theme directive instead of keeping it", async () => {
  const source = "%%{init: {\"themeCSS\": \".node rect { fill: url(//evil.example/x.svg#a); }\"}}%%" + newline + flow;
  const svg = await Effect.runPromise(renderDiagram("theme", source));
  expect(svg).not.toContain("evil.example");
  expect(visibleText(svg)).toContain("Timer");
});

type Tag = { readonly name: string; readonly attrs: ReadonlyMap<string, string> };

function tagsNamed(svg: string, name: string): Tag[] {
  return [...svg.matchAll(new RegExp("<" + name + "\\b([^>]*)>", "g"))].map(([, body = ""]) => ({
    name,
    attrs: new Map([...body.matchAll(/([^\s=]+)="([^"]*)"/g)].map(([, key = "", value = ""]) => [key, value])),
  }));
}

async function rawMermaid(source: string): Promise<string> {
  await Effect.runPromise(renderDiagram("warm", source));
  const mermaid = (await import("mermaid")).default;
  return (await mermaid.render("raw-" + crypto.randomUUID(), source)).svg;
}

const geometry = ["refX", "refY", "markerWidth", "markerHeight", "markerUnits", "orient"] as const;

test.each([
  ["classDiagram", "classDiagram" + newline + " Animal <|-- Dog" + newline + " Car *-- Wheel" + newline + " Pond o-- Duck"],
  ["flowchart TD", "flowchart TD" + newline + " A[Start] --> B[End]"],
  ["sequenceDiagram", "sequenceDiagram" + newline + " Alice->>Bob: Hello" + newline + " Bob-->>Alice: Hi"],
])("keeps the %s marker orientation and size instead of the 3x3 rightward default", async (_kind, source) => {
  const raw = await rawMermaid(source);
  const clean = sanitizeSvg(raw);
  const rawMarkers = tagsNamed(raw, "marker");
  const cleanMarkers = tagsNamed(clean, "marker");
  expect(rawMarkers.some(({ attrs }) => attrs.has("orient"))).toBe(true);
  expect(cleanMarkers).toHaveLength(rawMarkers.length);
  rawMarkers.forEach((marker, index) => {
    for (const attr of geometry) expect(cleanMarkers[index]?.attrs.get(attr)).toBe(marker.attrs.get(attr));
  });
});

test("keeps the label line offsets instead of moving every label up", async () => {
  const raw = await rawMermaid(flow);
  const offsets = (svg: string) => tagsNamed(svg, "tspan").map(({ attrs }) => attrs.get("dy"));
  expect(offsets(raw).some((dy) => dy !== undefined)).toBe(true);
  expect(offsets(sanitizeSvg(raw))).toEqual(offsets(raw));
});

test("keeps the C4 person icon as an inline PNG instead of dropping it", async () => {
  const raw = await rawMermaid("C4Context" + newline + " Person(user, \"Customer\")");
  const rawImages = tagsNamed(raw, "image").map(({ attrs }) => attrs.get("href"));
  expect(rawImages.length).toBeGreaterThan(0);
  expect(tagsNamed(sanitizeSvg(raw), "image").map(({ attrs }) => attrs.get("href"))).toEqual(rawImages);
});

test.each([
  ["remote", "https://evil.example/x.png"],
  ["protocol-relative", "//evil.example/x.png"],
  ["SVG data", "data:image/svg+xml;base64,PHN2Zy8+"],
])("drops an image with a %s source instead of loading it", (_kind, href) => {
  const svg = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><image href="${href}" width="1" height="1"/><rect width="1"/></svg>`);
  expect(svg).not.toContain("<image");
  expect(svg).toContain("<rect");
});

test("writes camelCase SVG element names instead of unknown lowercase ones", () => {
  const svg = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="c"><rect width="1"/></clipPath><linearGradient id="g"><stop offset="0"/></linearGradient></defs></svg>`);
  expect(svg).toContain("<clipPath id=\"c\">");
  expect(svg).toContain("<linearGradient id=\"g\">");
});

test("reports the diagram id when the source does not parse", async () => {
  const failure = await Effect.runPromise(Effect.flip(renderDiagram("broken-flow", broken)));
  expect(failure).toBeInstanceOf(DiagramRenderError);
  expect(failure.diagram).toBe("broken-flow");
  expect(failure.message.length).toBeGreaterThan(0);
});

test("renders missing diagrams once and reuses the file on the next save", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-diagrams-"));
  try {
    const report = await lampReport(lampDiagrams());
    const first = await ensured(directory, "timer.json", report);
    expect(first.rendered).toBe(1);
    expect(first.skipped).toBe(0);
    expect(first.failures).toEqual([]);
    const name = diagramFileName("timer.json", "flow", flow, "mermaid");
    expect(first.reports.get(diagramReportKey(report))?.images.get("flow")?.file).toBe(name);
    const second = await ensured(directory, "timer.json", report);
    expect(second.rendered).toBe(0);
    expect(second.skipped).toBe(1);
    expect(second.failures).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("reports a store problem when the directory cannot be listed", async () => {
  const failure = await Effect.runPromise(
    Effect.flip(ensureDiagrams({ directory: join(tmpdir(), "manus-missing"), documents: [] }).pipe(
      Effect.provide([BunFileSystem.layer, BunPath.layer]),
    )),
  );
  expect(failure).toBeInstanceOf(DiagramStoreError);
  expect(failure.message).toContain("Cannot list");
});

test("removes diagram files the report no longer references", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-diagrams-"));
  try {
    const stale = join(directory, "timer.diagram.removed.deadbeefdeadbeef.svg");
    writeFileSync(stale, "<svg></svg>");
    const report = await lampReport(lampDiagrams());
    const result = await ensured(directory, "timer.json", report);
    expect(result.rendered).toBe(1);
    expect(result.failures).toEqual([]);
    expect(await Bun.file(stale).exists()).toBe(false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("removes pictures of a deleted report while keeping another report's pictures", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-diagrams-"));
  try {
    const orphan = join(directory, "gone.diagram.flow.deadbeefdeadbeef.svg");
    const other = join(directory, "other.diagram.flow.deadbeefdeadbeef.svg");
    writeFileSync(orphan, "<svg></svg>");
    writeFileSync(other, "<svg></svg>");
    writeFileSync(join(directory, "other.json"), "{}");
    await ensured(directory, "timer.json", await lampReport(lampDiagrams()));
    expect(await Bun.file(orphan).exists()).toBe(false);
    expect(await Bun.file(other).exists()).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("redraws a picture named by the source-only hash instead of serving the stale file", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-diagrams-"));
  try {
    const sourceOnly = new Bun.CryptoHasher("sha256").update(flow).digest("hex").slice(0, 16);
    const old = join(directory, "timer.diagram.flow." + sourceOnly + ".svg");
    writeFileSync(old, "<svg><text>stale</text></svg>");
    const result = await ensured(directory, "timer.json", await lampReport(lampDiagrams()));
    expect(result.rendered).toBe(1);
    expect(await Bun.file(old).exists()).toBe(false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("keeps the good diagram and names the bad one instead of failing the save", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-diagrams-"));
  try {
    const report = await lampReport([...lampDiagrams(),
      { diagramId: "broken", notation: "mermaid", source: broken, title: "Broken", description: "A broken diagram." },
    ]);
    const result = await ensured(directory, "timer.json", report);
    expect(result.rendered).toBe(1);
    const failures: DiagramFailure[] = result.failures;
    expect(failures).toHaveLength(1);
    expect(result.failures[0]?.diagramId).toBe("broken");
    expect(result.failures[0]?.file).toBe("timer.json");
    expect(result.failures[0]?.message.length).toBeGreaterThan(0);
    expect(result.reports.get(diagramReportKey(report))?.images.has("flow")).toBe(true);
    expect(result.reports.get(diagramReportKey(report))?.errors.get("broken")?.length).toBeGreaterThan(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

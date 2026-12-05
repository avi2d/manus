import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import research from "../../examples/research.json";
import { lampContext, lampDiagramPart, lampOutline } from "../fixtures/lamp-brief.ts";
import { cli, withBoard } from "./support/board.ts";

function run(...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { code: result.exitCode, error: result.stderr.toString() };
}

const longText = "The measured quota remains usable even when the provider sends an invalid reset timestamp. The reader must retain the measured percentage and report the missing reset without discarding the rest of the valid observation from the provider.";

const records = {
  ...lampOutline, schemaVersion: 1, type: "brief", reportId: "stored-brief", version: 1,
  subject: "Stored brief", scope: longText, conclusion: "Keep the measurement.",
  author: { kind: "agent", name: "Agent" }, nextStep: null, limits: [], claims: [], evidence: [], questions: [],
};
const cases = [
  { name: "base-commit HTML", file: "legacy.html", id: "malformed-quota-resets",
    source: readFileSync(new URL("../fixtures/legacy-quota-resets.html", import.meta.url), "utf8"),
    text: "The collector replay[1] exercised refresh", citation: { href: "#evidence-collector-replay", marker: "[1]" } },
  { name: "JSON", file: "legacy.json", id: research.reportId,
    source: JSON.stringify({ ...research, scope: longText, conclusion: "Read the [quota guide](https://example.com/quota)." }),
    text: "quota guide" },
  { name: "rich JSON", file: "legacy.report.json", id: records.reportId,
    source: JSON.stringify({ records, body: [lampContext, lampDiagramPart,
      { tag: "p", children: [{ text: longText }] },
      { tag: "p", children: [{ tag: "a", href: "https://example.com/quota", children: [{ text: "quota guide" }] }] },
    ] }),
    text: "quota guide" },
];

function expectStoredText(html: string, { text, citation }: typeof cases[number]) {
  const article = JSDOM.fragment(html).querySelector("article");
  expect(article?.textContent).toContain(text);
  if (citation) {
    expect(article?.querySelector(`sup a[href="${citation.href}"]`)?.textContent).toBe(citation.marker);
  }
}

test.each(cases)("keeps stored $name text intact without weakening validate or publish", async (sample) => {
  const { file, id, source } = sample;
  const root = mkdtempSync(join(process.cwd(), ".stored-prose-"));
  const board = join(root, "board");
  mkdirSync(board);
  const input = join(board, file);
  writeFileSync(input, source);
  try {
    const invalid = run("validate", input);
    expect(invalid.code).toBe(1);
    expect(invalid.error).toContain("Evidence and checks");
    expect(run("publish", input, join(root, "published")).code).toBe(1);
    expect(run("render", board).code).toBe(0);
    const copy = join(root, "copy.html");
    expect(run("export", id, board, "--out", copy).code).toBe(0);
    expectStoredText(readFileSync(copy, "utf8"), sample);
    await withBoard(board, async (base) => {
      const response = await fetch(new URL("/reports/" + id + "/1", base));
      expect(response.status).toBe(200);
      expectStoredText(await response.text(), sample);
    });
    expect(run("notes", "pending", board).code).toBe(0);
    const fresh = join(root, "fresh.json");
    writeFileSync(fresh, JSON.stringify({ ...research, reportId: "fresh-report" }));
    expect(run("publish", fresh, board).code).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

test.each([
  { name: "script", body: "<script>alert(1)</script>", fix: "Remove <script>" },
  { name: "unsafe link", body: '<p><a href="javascript:alert(1)">Bad link</a></p>', fix: "Use #evidence-ID or #question-ID" },
  { name: "missing evidence", body: '<p><a href="#evidence-missing">Missing record</a></p>', fix: "Add the evidence record" },
  { name: "invalid nesting", body: "<p><ul><li>Bad nesting</li></ul></p>", fix: "Move <ul> out of <p>" },
])("refuses stored $name instead of bypassing safety with prose policy", ({ body, fix }) => {
  const root = mkdtempSync(join(process.cwd(), ".stored-safety-"));
  try {
    writeFileSync(join(root, "unsafe.html"), "---\n" + JSON.stringify(records) + "\n---\n" + body);
    const result = run("export", records.reportId, root, "--out", join(root, "copies", "copy.html"));
    expect(result.code).toBe(1);
    expect(result.error).toContain(fix);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

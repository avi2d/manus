import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
const records = {
  schemaVersion: 1,
  type: "brief",
  reportId: "reading-room",
  version: 1,
  subject: "Reading room lights",
  author: { kind: "agent", name: "Desk agent" },
  scope: "The desk beside the window",
  conclusion: "Keep the new lamp.",
  claims: [],
  evidence: [],
  limits: [],
  nextStep: null,
  questions: [],
};

function validate(extension: "html" | "report.json", source: string) {
  const dir = mkdtempSync(join(tmpdir(), "manus-body-"));
  try {
    const file = join(dir, `report.${extension}`);
    writeFileSync(file, source);
    const proc = Bun.spawnSync([process.execPath, cli, "validate", file]);
    return { code: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function html(body: string, manifest: unknown = records) {
  return `---\n${JSON.stringify(manifest)}\n---\n${body}\n`;
}

test("refuses a script instead of passing it through as a report part", () => {
  expect(validate("html", html("<p>Keep the lamp.</p>\n<script></script>"))).toEqual({
    code: 1,
    stdout: "",
    stderr: "Line 5: Remove <script>; it is not a report part.\n",
  });
});

test("refuses an event handler instead of passing it through on an allowed part", () => {
  expect(validate("html", html('<p onclick="">Keep the lamp.</p>'))).toEqual({
    code: 1,
    stdout: "",
    stderr: "Line 4: Remove onclick from <p>; that attribute is not allowed.\n",
  });
});

test("refuses an authored style instead of letting it hide report content", () => {
  expect(validate("html", html('<p\n style="display:none">Keep the lamp.</p>')).stderr).toStartWith("Line 5: Remove style");
});

test("refuses automatic paragraph repair instead of moving a list outside a paragraph", () => {
  expect(validate("html", html("<p>Keep the lamp.\n<ul><li>One switch.</li></ul></p>")).stderr)
    .toStartWith("Line 5: Move <ul> out of <p>");
});

test("refuses a short row instead of printing a table with missing cells", () => {
  const table = "<table><caption>Desk</caption><thead><tr><th>Light</th><th>Result</th></tr></thead>" +
    "<tbody><tr><td>510</td></tr></tbody></table>";
  expect(validate("html", html(table)).stderr).toBe("Line 4: Use <td> cells and give each body row as many cells as the header row.\n");
});

test("refuses a broken evidence link instead of rendering a link to an absent record", () => {
  expect(validate("html", html('<p><a href="#evidence-missing">Lamp receipt</a></p>')).stderr)
    .toBe("Line 4: Add the evidence record for #evidence-missing or fix the link.\n");
});

test("refuses a recommendation that names an option the question did not offer", () => {
  const options = [
    { optionId: "keep", label: "Keep", result: "Use the lamp." },
    { optionId: "replace", label: "Replace", result: "Try a new lamp." },
  ];
  const questions = [{
    questionId: "light", question: "Which lamp should we keep?", options,
    recommendation: { optionId: "other", basis: "No wiring changes." },
  }];
  expect(validate("html", html("<p>The lamp is ready.</p>", { ...records, questions })).stderr)
    .toBe("Line 2: Fix $.questions[0].recommendation.optionId: No option with ID: other\n");
});

test("refuses an invalid JSON body link at its line instead of accepting an untyped target", () => {
  const source = JSON.stringify({ records, body: [{
    tag: "p",
    children: [{ tag: "a", href: "#question-missing", children: [{ text: "Review the choice" }] }],
  }] }, null, 2);
  const line = source.split("\n").findIndex((text) => text.includes('"tag": "a"'));
  expect(validate("report.json", source).stderr)
    .toBe(`Line ${line}: Add the question record for #question-missing or fix the link.\n`);
});

test("refuses JSON body styles instead of ignoring extra properties on parts", () => {
  const source = JSON.stringify({ records, body: [{ tag: "p", style: "display:none", children: [{ text: "Read me" }] }] }, null, 2);
  const line = source.split("\n").findIndex((text) => text.includes('"style":'));
  expect(validate("report.json", source).stderr).toContain(`Line ${line + 1}: Fix $.body[0].style`);
});

test("prints the requested playbook instead of the full guide", () => {
  const proc = Bun.spawnSync([process.execPath, cli, "guide", "comparison"]);
  const output = proc.stdout.toString();
  expect(proc.exitCode).toBe(0);
  expect(output).toStartWith("Lead with the answer");
  expect(output).toContain("\nComparison\n");
  expect(output).toContain("\nGood:");
  expect(output).toContain("\nBad:");
  expect(output).not.toContain("\nTable\n");
});

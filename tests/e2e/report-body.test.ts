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
};

function validate(extension: string, source: string) {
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

function html(body: string) {
  return `---\n${JSON.stringify(records)}\n---\n${body}\n`;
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

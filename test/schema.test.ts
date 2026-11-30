import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import decision from "../examples/decision.json";
import choice from "../examples/option-choice.json";
import research from "../examples/research.json";
import review from "../examples/review.json";
import status from "../examples/status.json";
import visualReview from "../examples/visual-review.json";
import { decodeDocument } from "../src/schema.ts";

const scratch = mkdtempSync(join(tmpdir(), "manus-test-"));
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
let fileIndex = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function validateJson(input: string) {
  const file = join(scratch, `document-${fileIndex++}.json`);
  writeFileSync(file, input);
  const proc = Bun.spawnSync([process.execPath, cli, "validate", file]);
  return { code: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

function refusal(document: unknown, ...paths: string[]) {
  const result = validateJson(JSON.stringify(document));
  expect(result.code).toBe(1);
  expect(result.stdout).toBe("");
  for (const path of paths) {
    expect(result.stderr.split("\n").some((line) => line.startsWith(`${path}: `))).toBe(true);
  }
  return result.stderr;
}

test.each([
  ["research", research],
  ["option-choice", choice],
  ["review", review],
  ["status", status],
  ["visual-review", visualReview],
  ["decision", decision],
] as const)("imports the %s document instead of rejecting or reclassifying it", async (kind, sample) => {
  const document = await Effect.runPromise(decodeDocument(sample));
  expect(document.type).toBe(kind);
  expect(validateJson(JSON.stringify(sample))).toEqual({ code: 0, stdout: "Valid\n", stderr: "" });
});

test("refuses a checked claim instead of accepting an empty evidence link list", () => {
  const document = structuredClone(research);
  document.claims[0]!.evidenceIds = [];
  refusal(document, "$.claims[0].evidenceIds[0]");
});

test("refuses a partially checked claim instead of accepting an empty evidence link list", () => {
  const document = structuredClone(research);
  document.claims[0]!.checkStatus = "partially-checked";
  document.claims[0]!.evidenceIds = [];
  refusal(document, "$.claims[0].evidenceIds[0]");
});

test("refuses a research finding that links to an unchecked claim instead of accepting a finding without evidence", () => {
  refusal({ ...research, findingClaimIds: ["network-retry"] }, "$.findingClaimIds[0]");
});

test("refuses an unchecked claim instead of presenting it as a negative result", () => {
  refusal({ ...research, negativeResultClaimIds: ["network-retry"] }, "$.negativeResultClaimIds[0]");
});

test("accepts a partially checked negative result with evidence instead of requiring a full check", () => {
  const document = structuredClone(research);
  document.claims[1]!.checkStatus = "partially-checked";
  expect(validateJson(JSON.stringify(document)).code).toBe(0);
});

test("refuses a checked claim instead of treating its dangling ID as evidence", () => {
  const document = structuredClone(research);
  document.claims[0]!.evidenceIds = ["missing-run"];
  expect(refusal(document, "$.claims[0].evidenceIds[0]")).toContain("missing-run");
});

test("reports every repeated ID instead of silently keeping the last claim and evidence record", () => {
  const document = structuredClone(research);
  const claimIndex = document.claims.push(document.claims[0]!) - 1;
  const evidenceIndex = document.evidence.push(document.evidence[0]!) - 1;
  refusal(document, `$.claims[${claimIndex}].claimId`, `$.evidence[${evidenceIndex}].evidenceId`);
});

test.each([research, decision])("refuses unknown schema versions instead of reading them as v1", (document) => {
  refusal({ ...document, schemaVersion: 2 }, "$.schemaVersion");
});

test("refuses raw HTML in nested evidence instead of checking only top-level fields", () => {
  const document = structuredClone(research);
  document.evidence[0]!.excerpt = "Строка <!-- скрытый текст -->.";
  expect(refusal(document, "$.evidence[0].excerpt")).toContain("Raw HTML");
});

test("accepts comparison signs and code spans instead of banning all angle brackets", () => {
  const document = { ...research, conclusion: "Результат: 2 < 3. Пример кода: `<b>`." };
  expect(validateJson(JSON.stringify(document)).code).toBe(0);
});

test("refuses embedded images and non-web links instead of accepting all Markdown nodes", () => {
  refusal({ ...research, subject: "![Снимок](card.png)", conclusion: "[Данные](data:text/plain,example)" },
    "$.subject", "$.conclusion");
});

test("refuses a run without an expectation source or observation time instead of accepting a result alone", () => {
  const { expectation: _expectation, ...run } = research.evidence[0]!;
  refusal({ ...research, evidence: [{ ...run, observedAt: "2026-01-01" }] },
    "$.evidence[0].expectation", "$.evidence[0].observedAt");
});

test("refuses a choice instead of letting one option omit a comparison criterion", () => {
  const document = structuredClone(choice);
  document.options[1]!.assessments.pop();
  refusal(document, "$.options[1].assessments");
});

test("refuses two visual findings for one claim instead of keeping both locations", () => {
  const document = structuredClone(visualReview);
  document.findings[1]!.claimId = document.findings[0]!.claimId;
  refusal(document, "$.findings[1].claimId");
});

test("refuses to use one evidence record for both visual states", () => {
  refusal({ ...visualReview, afterEvidenceId: visualReview.beforeEvidenceId }, "$.afterEvidenceId");
});

test("refuses a decision that selects an option not offered in its question", () => {
  refusal({ ...decision, selectedOptionId: "other" }, "$.selectedOptionId");
});

test("refuses a decision without a report revision instead of treating it as approval of the latest report", () => {
  refusal({ ...decision, report: { reportId: decision.report.reportId } }, "$.report.version");
});

test("refuses malformed JSON at the file root instead of printing an unhandled exception", () => {
  const result = validateJson("{ invalid");
  expect(result.code).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toStartWith("$: ");
});

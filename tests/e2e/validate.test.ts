import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import decision from "../../examples/decision.json";
import choice from "../../examples/option-choice.json";
import research from "../../examples/research.json";
import review from "../../examples/review.json";
import status from "../../examples/status.json";
import visualReview from "../../examples/visual-review.json";

const scratch = mkdtempSync(join(tmpdir(), "manus-test-"));
const cli = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
let fileIndex = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function validateJson(input: string) {
  const file = join(scratch, `document-${fileIndex++}.json`);
  writeFileSync(file, input);
  const proc = Bun.spawnSync([process.execPath, cli, "validate", file]);
  return { code: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString().replaceAll(file, "<file>") };
}

function fixtureAt<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Missing fixture item at index ${index}`);
  return item;
}

function refusal(document: unknown, ...paths: string[]) {
  const result = validateJson(JSON.stringify(document));
  expect(result.code).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toEndWith("File: <file>\n");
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
] as const)("accepts the %s file instead of printing validation errors", (_kind, sample) => {
  expect(validateJson(JSON.stringify(sample))).toEqual({ code: 0, stdout: "Valid\n", stderr: "" });
});

test.each([research, choice, review, status, visualReview])(
  "names the file and missing Clear ask instead of accepting an incomplete $type report",
  (sample) => {
    const message = refusal({ ...sample, "Clear ask": undefined }, '$["Clear ask"]');
    expect(message).toEndWith("File: <file>\n");
  },
);

test("refuses a checked claim instead of accepting an empty evidence link list", () => {
  const document = structuredClone(research);
  fixtureAt(document.claims, 0).evidenceIds = [];
  refusal(document, "$.claims[0].evidenceIds[0]");
});

test("refuses a partially checked claim instead of accepting an empty evidence link list", () => {
  const document = structuredClone(research);
  const claim = fixtureAt(document.claims, 0);
  claim.checkStatus = "partially-checked";
  claim.evidenceIds = [];
  refusal(document, "$.claims[0].evidenceIds[0]");
});

const researchWithUncheckedClaim = {
  ...research,
  claims: [...research.claims, {
    claimId: "network-retry",
    kind: "unknown",
    checkStatus: "not-checked",
    text: "Whether the download retries is unknown.",
    evidenceIds: [],
  }],
};

test("refuses a research finding that links to an unchecked claim instead of accepting a finding without evidence", () => {
  refusal({ ...researchWithUncheckedClaim, findingClaimIds: ["network-retry"] }, "$.findingClaimIds[0]");
});

test("refuses an unchecked claim instead of presenting it as a negative result", () => {
  refusal({ ...researchWithUncheckedClaim, negativeResultClaimIds: ["network-retry"] }, "$.negativeResultClaimIds[0]");
});

test("accepts a partially checked negative result with evidence instead of requiring a full check", () => {
  const document = structuredClone(research);
  fixtureAt(document.claims, 1).checkStatus = "partially-checked";
  expect(validateJson(JSON.stringify(document)).code).toBe(0);
});

test("refuses a checked claim instead of treating its dangling ID as evidence", () => {
  const document = structuredClone(research);
  fixtureAt(document.claims, 0).evidenceIds = ["missing-run"];
  expect(refusal(document, "$.claims[0].evidenceIds[0]")).toContain("missing-run");
});

test("reports every repeated ID instead of silently keeping the last claim and evidence record", () => {
  const document = structuredClone(research);
  const claimIndex = document.claims.push(fixtureAt(document.claims, 0)) - 1;
  const evidenceIndex = document.evidence.push(fixtureAt(document.evidence, 0)) - 1;
  refusal(document, `$.claims[${claimIndex}].claimId`, `$.evidence[${evidenceIndex}].evidenceId`);
});

test("accepts an older report without its revision time instead of refusing files written before reportedAt", () => {
  const { reportedAt: _reportedAt, ...document } = research;
  expect(validateJson(JSON.stringify(document))).toEqual({ code: 0, stdout: "Valid\n", stderr: "" });
});

test("refuses a revision time that is not a UTC timestamp instead of showing an unreadable date", () => {
  refusal({ ...research, reportedAt: "2026-01-01" }, "$.reportedAt");
});

test.each([research, decision])("refuses unknown schema versions instead of reading them as v1", (document) => {
  refusal({ ...document, schemaVersion: 2 }, "$.schemaVersion");
});

test("refuses raw HTML in nested evidence instead of checking only top-level fields", () => {
  const document = structuredClone(research);
  fixtureAt(document.evidence, 0).excerpt = "Line <!-- hidden text -->.";
  expect(refusal(document, "$.evidence[0].excerpt")).toContain("Raw HTML");
});

test("accepts comparison signs and code spans instead of banning all angle brackets", () => {
  const document = { ...research, conclusion: "Result: 2 < 3. Code example: `<b>`." };
  expect(validateJson(JSON.stringify(document)).code).toBe(0);
});

test("refuses embedded images and non-web links instead of accepting all Markdown nodes", () => {
  refusal({ ...research, subject: "![Screenshot](card.png)", conclusion: "[Data](data:text/plain,example)" },
    "$.subject", "$.conclusion");
});

test("refuses a run without an expectation source or observation time instead of accepting a result alone", () => {
  const { expectation: _expectation, ...run } = fixtureAt(research.evidence, 0);
  refusal({ ...research, evidence: [{ ...run, observedAt: "2026-01-01" }] },
    "$.evidence[0].expectation", "$.evidence[0].observedAt");
});

test("refuses a choice instead of letting one option omit a comparison criterion", () => {
  const document = structuredClone(choice);
  fixtureAt(document.options, 1).assessments.pop();
  refusal(document, "$.options[1].assessments");
});

test("refuses two visual findings for one claim instead of keeping both locations", () => {
  const document = structuredClone(visualReview);
  fixtureAt(document.findings, 1).claimId = fixtureAt(document.findings, 0).claimId;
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

const diagram = {
  diagramId: "timer-flow",
  notation: "mermaid",
  source: "flowchart LR; Timer -->|turns off| Lamp",
  title: "What happens when the timer ends",
  description: "The timer turns off the lamp.",
  evidenceIds: ["export-run"],
};

test("accepts a diagram with a title and text description instead of refusing a report level figure", () => {
  expect(validateJson(JSON.stringify({ ...research, diagrams: [diagram] })).code).toBe(0);
});

test("refuses a diagram without a text description instead of showing a figure no one can check", () => {
  const { description: _description, ...withoutDescription } = diagram;
  refusal({ ...research, diagrams: [withoutDescription] }, "$.diagrams[0].description");
});

test("refuses an unknown diagram notation instead of saving source the board cannot draw", () => {
  refusal({ ...research, diagrams: [{ ...diagram, notation: "plantuml" }] }, "$.diagrams[0].notation");
});

test("refuses diagram source at 4000 characters instead of treating the limit as inclusive", () => {
  expect(validateJson(JSON.stringify({ ...research, diagrams: [{ ...diagram, source: "A".repeat(3999) }] })).code).toBe(0);
  expect(refusal({ ...research, diagrams: [{ ...diagram, source: "A".repeat(4000) }] }, "$.diagrams[0].source"))
    .toContain("Keep diagram source under 4000 characters.");
});

test("refuses an oversized diagram source instead of saving text the page cannot show", () => {
  refusal({ ...research, diagrams: [{ ...diagram, source: "A-->B\n".repeat(700) }] }, "$.diagrams[0].source");
});

test("refuses a diagram that links to missing evidence instead of keeping a dangling evidence link", () => {
  const stderr = refusal(
    { ...research, diagrams: [{ ...diagram, evidenceIds: ["missing-run"] }] },
    "$.diagrams[0].evidenceIds[0]",
  );
  expect(stderr).toContain("missing-run");
});

test("refuses repeated diagram IDs instead of keeping two figures under one name", () => {
  refusal({ ...research, diagrams: [diagram, diagram] }, "$.diagrams[1].diagramId");
});

test("refuses a diagram as an option label instead of accepting a record where only text belongs", () => {
  const [first, ...rest] = choice.options;
  refusal({ ...choice, options: [{ ...first, label: diagram }, ...rest] }, "$.options[0].label");
});

test("names only the missing field of a research report instead of listing other document shapes", () => {
  const { question: _question, ...document } = research;
  expect(refusal(document)).toBe("$.question: Missing key\nFile: <file>\n");
});

test("names only the missing field of a decision instead of printing the report union", () => {
  const { decidedAt: _decidedAt, ...document } = decision;
  expect(refusal(document)).toBe("$.decidedAt: Missing key\nFile: <file>\n");
});

const allowedTypes = `$.type: Expected one of "research", "option-choice", "review", "status", "visual-review", "decision"\nFile: <file>\n`;

test("names the allowed types on one line instead of a report union that omits decision when type is missing", () => {
  const { type: _type, ...document } = research;
  expect(refusal(document)).toBe(allowedTypes);
});

test("names the allowed types on one line instead of a report union that omits decision when type is unknown", () => {
  expect(refusal({ ...research, type: "memo" })).toBe(allowedTypes);
});

test.each(["42", "[]", "null", '"research"'])("names the file root instead of a type field that %s does not have", (json) => {
  const result = validateJson(json);
  expect(result.code).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe(
    `$: Expected an object whose type is one of "research", "option-choice", "review", "status", "visual-review", "decision"\nFile: <file>\n`,
  );
});

test.each(["json", "html", "report.json"])(
  "names an unreadable %s file once instead of repeating its path",
  (extension) => {
    const file = join(scratch, `missing.${extension}`);
    const proc = Bun.spawnSync([process.execPath, cli, "validate", file]);
    expect(proc.exitCode).toBe(1);
    expect(proc.stdout.toString()).toBe("");
    expect(proc.stderr.toString().replaceAll(file, "<file>")).toBe("$: Cannot read the file\nFile: <file>\n");
  },
);

test("refuses malformed JSON at the file root instead of printing an unhandled exception", () => {
  const result = validateJson("{ invalid");
  expect(result.code).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toStartWith("$: ");
  expect(result.stderr).toEndWith("File: <file>\n");
});

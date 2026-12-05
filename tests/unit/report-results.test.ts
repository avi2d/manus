import { expect, test } from "bun:test";
import { Effect } from "effect";
import { JSDOM } from "jsdom";
import { makeBoard } from "../../src/board.ts";
import { reportPage } from "../../src/board-pages.tsx";
import { decodeBrief } from "../../src/brief.ts";
import { renderExportHtml } from "../../src/export-page.tsx";
import { checkNoteTarget } from "../../src/note-targets.ts";
import { decodeDocument } from "../../src/schema.ts";
import { lampContextHtml, lampDiagramHtml, lampOutline } from "../fixtures/lamp-brief.ts";
import research from "../../examples/research.json";
import choice from "../../examples/option-choice.json";
import review from "../../examples/review.json";
import status from "../../examples/status.json";
import visual from "../../examples/visual-review.json";

const renderers = [
  { name: "board", render: reportPage },
  { name: "offline copy", render: (entry: Parameters<typeof reportPage>[0]) =>
    renderExportHtml(entry, "", { images: new Map(), errors: new Map() }) },
];

for (const { name, render } of renderers) {
  test.each([research, choice, review, status, visual])(
    `keeps $type claim text visible instead of substituting proof links in the ${name}`,
    async (sample) => {
      const report = await Effect.runPromise(decodeDocument(sample));
      const board = await Effect.runPromise(makeBoard([report]));
      const entry = [...board.values()][0];
      if (!entry) throw new Error("Missing report.");
      const document = new JSDOM(render(entry)).window.document;
      document.querySelector("#evidence")?.closest("details")?.remove();
      const main = document.querySelector("article")?.textContent;
      for (const claim of sample.claims) expect(main).toContain(claim.text);
      const done = document.querySelector('section[aria-label="Already done"]');
      expect(done?.querySelector('a[href^="#evidence-"]')).toBeNull();
    },
  );

  test.each([status, choice])(`shows empty $type proof instead of an empty disclosure in the ${name}`, async (sample) => {
    const input = sample.type === "status"
      ? { ...sample, claims: [], evidence: [], changeClaimIds: [], remainingSteps: [], uncertainties: [], checks: [] }
      : { ...sample, claims: [], evidence: [], checks: [] };
    const report = await Effect.runPromise(decodeDocument(input));
    const board = await Effect.runPromise(makeBoard([report]));
    const entry = [...board.values()][0];
    if (!entry) throw new Error("Missing report.");
    const document = new JSDOM(render(entry)).window.document;
    expect(document.querySelector("#evidence")?.parentElement?.textContent).toContain("No evidence or checks recorded.");
  });

  test(`keeps brief claims visible instead of hiding them in the ${name}`, async () => {
    const records = {
      ...lampOutline, schemaVersion: 1, type: "brief", reportId: "claim-brief", version: 1,
      subject: "Lamp", scope: "Desk", conclusion: "Keep it.", author: { kind: "agent", name: "Agent" },
      claims: [{ claimId: "light", kind: "observation", text: "The lamp lights the desk.",
        checkStatus: "not-checked", evidenceIds: [] }],
      evidence: [], limits: [], nextStep: null, questions: [],
    };
    const report = await Effect.runPromise(decodeBrief("---\n" + JSON.stringify(records) + "\n---\n" +
      lampContextHtml + lampDiagramHtml, "html"));
    const board = await Effect.runPromise(makeBoard([report]));
    const entry = [...board.values()][0];
    if (!entry) throw new Error("Missing report.");
    const document = new JSDOM(render(entry)).window.document;
    expect(document.querySelector('section[aria-label="Already done"]')?.textContent).toContain("The lamp lights the desk.");
  });

  test(`shows the unchecked inference in the comparison instead of hiding its basis behind a claim link in the ${name}`, async () => {
    const report = await Effect.runPromise(decodeDocument(choice));
    const board = await Effect.runPromise(makeBoard([report]));
    const entry = [...board.values()][0];
    if (!entry) throw new Error("Missing report.");
    const document = new JSDOM(render(entry)).window.document;
    const comparison = document.getElementById("details")?.closest("section");
    const basis = [...(comparison?.querySelectorAll("dt") ?? [])].find((term) => term.textContent === "Why this option")?.nextElementSibling;
    expect(basis?.textContent).toContain(choice.recommendation.basis);
    expect(basis?.querySelector("p")?.textContent).toBe("Inference · Unchecked");
    expect(basis?.querySelector("a")).toBeNull();
    expect(document.querySelector('section[aria-label="Already done"]')?.textContent).not.toContain(choice.recommendation.basis);
  });

  test(`labels each listed partial claim and counts only the conclusion instead of an unattributed total in the ${name}`, async () => {
    const report = await Effect.runPromise(decodeDocument({
      ...research, claims: research.claims.map((claim) => ({ ...claim, checkStatus: "partially-checked" })),
    }));
    const board = await Effect.runPromise(makeBoard([report]));
    const entry = [...board.values()][0];
    if (!entry) throw new Error("Missing report.");
    const document = new JSDOM(render(entry)).window.document;
    const done = document.querySelector('section[aria-label="Already done"]');
    const listed = [...(done?.querySelectorAll("li") ?? [])];
    expect(listed.map((item) => item.querySelector("p")?.textContent)).toEqual(["Partially checked"]);
    expect(done?.textContent).toContain("1 claim partially checked.");
  });

  test(`marks a cited After record as After instead of its array position in the ${name}`, async () => {
    const [diagram] = visual.diagrams;
    if (!diagram) throw new Error("Missing diagram fixture.");
    const report = await Effect.runPromise(decodeDocument({
      ...visual, diagrams: [{ ...diagram, evidenceIds: [visual.afterEvidenceId] }],
    }));
    const board = await Effect.runPromise(makeBoard([report]));
    const entry = [...board.values()][0];
    if (!entry) throw new Error("Missing report.");
    const document = new JSDOM(render(entry)).window.document;
    const marker = document.querySelector(`a[href="#evidence-${visual.afterEvidenceId}"]`);
    const card = document.getElementById(`evidence-${visual.afterEvidenceId}`);
    expect(marker?.textContent).toBe("[After]");
    expect(card?.querySelector("h3")?.textContent).toBe("After");
  });
}

test.each([
  { name: "status with steps", sample: status },
  { name: "status without steps", sample: { ...status, remainingSteps: [] } },
  { name: "research", sample: research },
  { name: "option choice", sample: choice },
  { name: "review", sample: review },
  { name: "visual review", sample: visual },
])("accepts details notes on the $name page only when the page shows #details", async ({ sample }) => {
  const report = await Effect.runPromise(decodeDocument(sample));
  if (report.type === "decision") throw new Error("Expected report.");
  const board = await Effect.runPromise(makeBoard([report]));
  const entry = [...board.values()][0];
  if (!entry) throw new Error("Missing report.");
  const document = new JSDOM(reportPage(entry)).window.document;
  const accepted = checkNoteTarget(report, { kind: "section", sectionId: "details" }) === undefined;
  expect(accepted).toBe(document.getElementById("details") !== null);
});

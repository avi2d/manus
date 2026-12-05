import { expect, test } from "bun:test";
import { Effect } from "effect";
import { JSDOM } from "jsdom";
import { makeBoard, type BoardEntry } from "../../src/board.ts";
import { reportPage } from "../../src/board-pages.tsx";
import { decodeBrief } from "../../src/brief.ts";
import { renderExportHtml } from "../../src/export-page.tsx";
import { decodeDocument } from "../../src/schema.ts";
import { lampOutline, lampContextHtml, lampDiagramHtml } from "../fixtures/lamp-brief.ts";
import research from "../../examples/research.json";
import choice from "../../examples/option-choice.json";
import review from "../../examples/review.json";
import status from "../../examples/status.json";
import visualReview from "../../examples/visual-review.json";
import decision from "../../examples/decision.json";

const titles = [
  "Goal and expected result", "Current situation and facts", "Already done", "Constraints and inputs", "Clear ask",
] as const;
type Title = typeof titles[number];
const limits = ["Only the measured input is covered."];
const renderers = [
  { name: "board", render: (entry: BoardEntry) => reportPage(entry) },
  { name: "offline copy", render: (entry: BoardEntry) => renderExportHtml(entry, "", { images: new Map(), errors: new Map() }) },
];

async function entryFor(input: unknown): Promise<BoardEntry> {
  const report = await Effect.runPromise(decodeDocument(input));
  if (report.type === "decision") throw new Error("Expected a report.");
  const board = await Effect.runPromise(makeBoard([report]));
  const entry = board.get(`/reports/${report.reportId}/${report.version}`);
  if (!entry) throw new Error("Missing report.");
  return entry;
}

function technicalDetail(document: Document, text: string) {
  const evidence = document.querySelector("#evidence");
  expect(evidence?.closest("details")?.hasAttribute("open")).toBe(false);
  expect(evidence?.textContent).toContain(text);
  for (const title of titles) {
    expect(document.querySelector(`section[aria-label="${title}"]`)?.textContent).not.toContain(text);
  }
}

function placement(document: Document, title: Title, text: string) {
  for (const candidate of titles) {
    const section = document.querySelector(`section[aria-label="${candidate}"]`);
    expect(section).not.toBeNull();
    if (candidate === title) expect(section?.textContent).toContain(text);
    else expect(section?.textContent).not.toContain(text);
  }
}

for (const { name, render } of renderers) {
  test.each([research, choice, review, status, visualReview])(
    `keeps $type limits in constraints instead of facts in the ${name}`,
    async (sample) => {
      const entry = await entryFor({ ...sample, ...lampOutline, limits });
      placement(new JSDOM(render(entry)).window.document, "Constraints and inputs", limits[0] ?? "");
    },
  );

  test(`keeps open status work and replies out of Already done in the ${name}`, async () => {
    const entry = await entryFor({
      ...status, ...lampOutline, limits,
      waitingOn: [{ owner: { kind: "person", name: "Reviewer" }, response: "Choose the capture device." }],
    });
    const document = new JSDOM(render(entry)).window.document;
    placement(document, "Current situation and facts", status.remainingSteps[0]?.step ?? "");
    technicalDetail(document, status.remainingSteps[0]?.check ?? "");
    placement(document, "Constraints and inputs", status.uncertainties[0]?.unknown ?? "");
    technicalDetail(document, status.uncertainties[0]?.firstCheck ?? "");
    placement(document, "Clear ask", "Choose the capture device.");
    placement(document, "Clear ask", "Reviewer");
  });

  test(`keeps untested research and assumptions out of Already done in the ${name}`, async () => {
    const entry = await entryFor({ ...research, ...lampOutline, limits });
    const document = new JSDOM(render(entry)).window.document;
    placement(document, "Current situation and facts", research.notChecked[0] ?? "");
    placement(document, "Constraints and inputs", research.assumptions[0] ?? "");
    technicalDetail(document, research.method);
  });

  test.each(["active", "complete", "superseded"] as const)(
    `keeps unrun checks out of Already done without hiding failed checks for %s reviews in the ${name}`,
    async (kind) => {
      const entry = await entryFor({
        ...review, ...lampOutline, limits,
        requiredChecks: [
          ...review.requiredChecks,
          { name: "Keyboard check failed", status: "failed", evidenceId: "empty-list" },
        ],
      });
      const state = kind === "superseded" ? { kind, version: 2 } : { kind };
      const document = new JSDOM(render({ ...entry, state })).window.document;
      placement(document, "Already done", "Keyboard check failed");
      expect(document.querySelector('section[aria-label="Already done"]')?.textContent).toContain("1 check failed");
      technicalDetail(document, "Текст в пустом списке");
      placement(document, "Current situation and facts", "Чтение с экрана");
      expect(document.querySelector('section[aria-label="Current situation and facts"] #open-checks')?.textContent).toBe("Checks still open");
      technicalDetail(document, "Проверку проведёт агент перед запросом согласования.");
      placement(document, "Constraints and inputs", review.risk);
      placement(document, "Constraints and inputs", review.rollback);
    },
  );

  test(`does not nest proof under Clear ask or skip a heading level before the diagram in the ${name}`, async () => {
    const document = new JSDOM(render(await entryFor(choice))).window.document;
    expect(document.querySelector("#diagrams")?.tagName).toBe("H2");
    expect(document.querySelector("#details")?.tagName).toBe("H2");
    expect(document.querySelector("#evidence")?.previousElementSibling?.querySelector("h2")?.textContent).toBe("Evidence and checks");
    expect(document.querySelector("#evidence #claims")?.tagName).toBe("H3");
  });

  test(`keeps the visual-review setup in Evidence and checks instead of the main text in the ${name}`, async () => {
    const entry = await entryFor({ ...visualReview, ...lampOutline, limits });
    const document = new JSDOM(render(entry)).window.document;
    technicalDetail(document, visualReview.browser);
    technicalDetail(document, visualReview.input);
  });
}

test.each([research, choice, review, status, visualReview])(
  "puts the $type opening diagram beside the five outline headings and nests other detail headings below them instead of flattening them",
  async (sample) => {
    const entry = await entryFor(sample);
    const document = new JSDOM(reportPage(entry)).window.document;
    for (const title of titles) {
      const section = document.querySelector(`section[aria-label="${title}"]`);
      expect(Array.from(section?.querySelectorAll("h2") ?? [], (heading) => heading.textContent)).toEqual([title]);
    }
    expect(document.querySelector("#diagrams")?.tagName).toBe("H2");
    expect(document.querySelector("#details")?.tagName).toBe(sample.type === "option-choice" ? "H2" : "H3");
    expect(document.querySelector("#conclusion")?.tagName).toBe("H3");
    expect(document.querySelector("#evidence")?.closest("details")?.querySelector("summary")?.textContent).toBe("Evidence and checks");
  },
);

test.each(["html", "json"] as const)(
  "shifts %s brief headings and question headings instead of repeating their parent's level",
  async (format) => {
    const records = {
      schemaVersion: 1, type: "brief", reportId: "outline-brief", version: 1,
      ...lampOutline, subject: "Lamp", scope: "Desk", author: { kind: "agent", name: "Agent" },
      conclusion: "Keep the lamp.", limits, claims: [], evidence: [], nextStep: null,
      questions: [{
        questionId: "lamp", question: "Which lamp?",
        options: [{ optionId: "keep", label: "Keep", result: "Keep the desk lit." },
          { optionId: "replace", label: "Replace", result: "Use a different lamp." }],
        recommendation: { optionId: "keep", basis: "The lamp works." },
      }],
    };
    const report = await Effect.runPromise(decodeBrief(
      format === "html"
        ? `---\n${JSON.stringify(records)}\n---\n${lampContextHtml}${lampDiagramHtml}<section><h2>Finished checks</h2><h3>Light check</h3><p>The check passed.</p></section>`
        : JSON.stringify({ records, body: [
          { tag: "ul", children: [{ tag: "li", children: [{ tag: "strong", children: [{ text: "The lamp works." }] }] }] },
          { tag: "diagram", notation: "mermaid", title: "Lamp", description: "Lamp works.", source: "flowchart LR; Lamp --> Desk" },
          { tag: "section", children: [
            { tag: "h2", children: [{ text: "Finished checks" }] },
            { tag: "h3", children: [{ text: "Light check" }] },
            { tag: "p", children: [{ text: "The check passed." }] },
          ] },
        ] }),
      format,
    ));
    const board = await Effect.runPromise(makeBoard([report]));
    const entry = [...board.values()][0];
    if (!entry) throw new Error("Missing brief.");
    const document = new JSDOM(reportPage(entry)).window.document;
    expect(document.querySelector("#decision-context")?.tagName).toBe("H2");
    expect(document.querySelector("#questions")?.tagName).toBe("H3");
    expect(document.querySelector('[id="question-prompt:lamp"]')?.tagName).toBe("H4");
    expect(document.querySelector("#next-step-label")?.tagName).toBe("H3");
    expect(document.querySelector(".report-body h3")?.textContent).toBe("Finished checks");
    expect(document.querySelector(".report-body h4")?.textContent).toBe("Light check");
    expect(document.querySelector(".report-body h2")).toBeNull();
    placement(document, "Constraints and inputs", limits[0] ?? "");
  },
);

test("nests recorded decision prompts below their section instead of making them peers", async () => {
  const report = await Effect.runPromise(decodeDocument(research));
  const recorded = await Effect.runPromise(decodeDocument({ ...decision, report: { reportId: research.reportId, version: 1 } }));
  const board = await Effect.runPromise(makeBoard([report, recorded]));
  const entry = [...board.values()][0];
  if (!entry) throw new Error("Missing report.");
  const document = new JSDOM(reportPage(entry)).window.document;
  expect(document.querySelector("#decisions")?.tagName).toBe("H3");
  expect(document.querySelector('[id^="decision-"] h4')?.textContent).toBe(decision.question);
});

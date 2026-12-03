import { expect, test } from "bun:test";
import { Effect } from "effect";
import { JSDOM } from "jsdom";
import { makeBoard, type Report } from "../../src/board.ts";
import { reportPage } from "../../src/board-pages.tsx";
import { decodeBrief } from "../../src/brief.ts";
import { createDraft, deliverDraft, emptyNotes, notesFor } from "../../src/notes.ts";
import { decodeDocument } from "../../src/schema.ts";
import research from "../../examples/research.json";
import choice from "../../examples/option-choice.json";
import review from "../../examples/review.json";
import status from "../../examples/status.json";
import visualReview from "../../examples/visual-review.json";

const records = {
  schemaVersion: 1, type: "brief", reportId: "opening", version: 1,
  subject: "Lamp timer", scope: "Window desk", conclusion: "Keep the timer.",
  author: { kind: "agent", name: "Desk agent" }, nextStep: null,
  limits: [], claims: [], evidence: [], questions: [],
};
const contextHtml = "<ul><li>The <strong>timer</strong> turns off the lamp.</li></ul>";
const context = { tag: "ul", children: [{ tag: "li", children: [
  { text: "The " }, { tag: "strong", children: [{ text: "timer" }] }, { text: " turns off the lamp." },
] }] };
const diagram = {
  tag: "diagram", notation: "mermaid", title: "Timer flow",
  description: "The timer turns off the lamp.", source: "flowchart LR; Timer --> Lamp",
};
const diagramHtml = '<diagram notation="mermaid" title="Timer flow" description="The timer turns off the lamp.">flowchart LR; Timer --> Lamp</diagram>';
const recordDiagram = { diagramId: "timer", notation: "mermaid", title: diagram.title, description: diagram.description, source: diagram.source };

function html(body: string, data: unknown = records): string {
  return `---\n${JSON.stringify(data)}\n---\n${body}\n`;
}

async function pageFor(report: Report): Promise<Document> {
  const board = await Effect.runPromise(makeBoard([report]));
  const entry = board.get(`/reports/${report.reportId}/${report.version}`);
  if (!entry) throw new Error("Missing report revision.");
  return new JSDOM(reportPage(entry)).window.document;
}

test.each(["html", "json"] as const)(
  "accepts wrapped %s theses instead of counting source newlines as sentences",
  async (format) => {
    const source = format === "html"
      ? html("<ul>\n<li>Provider readers disagree on whether to keep\n<strong>quota headroom</strong> when a reset is malformed.</li>\n</ul>" + diagramHtml)
      : JSON.stringify({ records, body: [{ tag: "ul", children: [{ tag: "li", children: [
        { text: "Provider readers disagree on whether to keep\r\n" },
        { tag: "strong", children: [{ text: "quota headroom" }] },
        { text: " when a reset is malformed." },
      ] }] }, diagram] });
    const report = await Effect.runPromise(decodeBrief(source, format));
    expect(report.type).toBe("brief");
  },
);

test.each(["html", "json"] as const)(
  "refuses unaccented %s theses instead of accepting plain or empty bold text",
  async (format) => {
    for (const accent of ["missing", "blank"] as const) {
      const source = format === "html"
        ? html(`<ul><li>The ${accent === "blank" ? "<strong> </strong>" : ""}timer turns off the lamp.</li></ul>` + diagramHtml)
        : JSON.stringify({ records, body: [{ tag: "ul", children: [{ tag: "li", children: [
          ...(accent === "blank" ? [{ tag: "strong", children: [{ text: " " }] }] : []),
          { text: "The timer turns off the lamp." },
        ] }] }, diagram] });
      const result = await Effect.runPromise(Effect.result(decodeBrief(source, format)));
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(result.failure.message).toContain("Context first: Bold");
    }
  },
);

test.each(["html", "json"] as const)(
  "refuses %s record diagrams instead of keeping a second brief diagram path",
  async (format) => {
    const data = { ...records, diagrams: [recordDiagram] };
    const source = format === "html" ? html(contextHtml + diagramHtml, data)
      : JSON.stringify({ records: data, body: [context, diagram] });
    const result = await Effect.runPromise(Effect.result(decodeBrief(source, format)));
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(result.failure.message).toContain("diagrams");
  },
);

test.each([
  ["section heading", "<section><h2>Timer details</h2>", "</section>"],
  ["section subheading", "<section><h3>Timer details</h3>", "</section>"],
  ["figure caption", "<figure><figcaption>Timer details</figcaption>", "</figure>"],
  ["enclosing section", "<section><h2>Timer details</h2><figure><figcaption>Timer caption</figcaption>", "</figure></section>"],
])("drops an orphan %s instead of leaving a label after moving its picture", async (_name, before, after) => {
  const report = await Effect.runPromise(decodeBrief(html(contextHtml + before + diagramHtml + after), "html"));
  const document = await pageFor(report);
  expect(document.querySelector(".report-body")).toBeNull();
  expect(document.querySelectorAll("figure")).toHaveLength(1);
  expect(document.body.textContent).not.toContain("Timer details");
});

test.each([
  ["section", "<section><h2>Timer details</h2>", "</section>"],
  ["figure", "<figure><figcaption>Timer details</figcaption>", "</figure>"],
])("keeps substantive %s content instead of dropping it with the moved picture", async (_name, before, after) => {
  const report = await Effect.runPromise(decodeBrief(
    html(contextHtml + before + diagramHtml + "<p>Restart passed.</p>" + diagramHtml + after), "html",
  ));
  const document = await pageFor(report);
  expect(document.querySelector(".report-body")?.textContent).toContain("Restart passed.");
  expect(document.querySelector(".report-body")?.textContent).toContain("Timer details");
  expect(document.querySelectorAll("figure img, figure details")).toHaveLength(2);
});

test("delivers a Decision context note instead of refusing a section the brief shows", async () => {
  const report = await Effect.runPromise(decodeBrief(html(contextHtml + diagramHtml), "html"));
  const document = await pageFor(report);
  expect(document.getElementById("decision-context")).not.toBeNull();
  const draft = createDraft(emptyNotes(), report, {
    draftId: "context-note", idempotencyKey: "context-send", reportId: report.reportId, version: report.version,
    target: { kind: "section", sectionId: "decision-context" }, text: "Check the timer.",
    createdAt: "2026-01-01T09:00:00Z",
  });
  if ("error" in draft) throw new Error(draft.error);
  const sent = deliverDraft(draft.store, report, "context-note", "context-send", "2026-01-01T09:01:00Z", false);
  if ("error" in sent) throw new Error(sent.error);
  expect(notesFor(sent.store, report.reportId, report.version).sent).toHaveLength(1);
});

test.each([research, choice, review, status, visualReview])(
  "refuses missing or empty diagrams for $type instead of accepting a text-only report",
  async (sample) => {
    for (const diagrams of [undefined, []]) {
      const result = await Effect.runPromise(Effect.result(decodeDocument({ ...sample, diagrams })));
      expect(result._tag).toBe("Failure");
    }
  },
);

test.each([research, choice, review, status, visualReview])(
  "opens $type with its diagrams instead of burying them after the detailed records",
  async (sample) => {
    const report = await Effect.runPromise(decodeDocument({
      ...sample, diagrams: [recordDiagram, { ...recordDiagram, diagramId: "second" }],
    }));
    if (report.type === "decision") throw new Error("Expected a report.");
    const document = await pageFor(report);
    const diagrams = document.querySelector('[aria-labelledby="diagrams"]');
    const details = document.querySelector('[aria-labelledby="details"]');
    expect(diagrams).not.toBeNull();
    expect(details).not.toBeNull();
    if (!diagrams || !details) throw new Error("Missing report sections.");
    expect(diagrams.compareDocumentPosition(details) & 4).toBe(4);
    expect(document.querySelectorAll("#diagram-timer")).toHaveLength(1);
    expect(document.querySelectorAll("#diagram-second")).toHaveLength(1);
  },
);

test("ignores generated example pictures instead of hiding authored diagrams or leaving build output untracked", () => {
  for (const path of ["examples/status.diagram.timer.0123456789abcdef.svg", "examples/briefs/export-retry.diagram.body-1.0123456789abcdef.svg"]) {
    expect(Bun.spawnSync(["git", "check-ignore", "--quiet", "--no-index", path]).exitCode).toBe(0);
  }
  expect(Bun.spawnSync(["git", "check-ignore", "--quiet", "--no-index", "examples/authored.svg"]).exitCode).toBe(1);
});

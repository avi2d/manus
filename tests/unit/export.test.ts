import { expect, test } from "bun:test";
import { Effect } from "effect";
import { makeBoard, type BoardEntry } from "../../src/board.ts";
import { lampOutline, lampContextHtml, lampDiagramHtml } from "../fixtures/lamp-brief.ts";
import { decodeBrief } from "../../src/brief.ts";
import { checkExportHtml, renderExportHtml, svgDataUrl } from "../../src/export-page.tsx";
import { decodeDocumentJson } from "../../src/schema.ts";
import choice from "../../examples/option-choice.json";
import decision from "../../examples/decision.json";
import research from "../../examples/research.json";

const css = "html{color:black}";

async function entryFor(documents: readonly unknown[]): Promise<BoardEntry> {
  const decoded = await Effect.runPromise(Effect.forEach(documents, (document) =>
    decodeDocumentJson(JSON.stringify(document))));
  const board = await Effect.runPromise(makeBoard(decoded));
  const entry = board.get("/reports/csv-retry/1") ?? [...board.values()][0];
  if (!entry) throw new Error("Missing board entry.");
  return entry;
}

function timedChoice() {
  return {
    ...choice,
    diagrams: [{
      diagramId: "timer-flow",
      notation: "mermaid",
      source: "flowchart LR; Timer --> Lamp",
      title: "Timer flow",
      description: "The timer turns off the lamp.",
    }],
  };
}

test("keeps the recorded answer instead of dropping the decision from the copy", async () => {
  const entry = await entryFor([choice, decision]);
  const page = renderExportHtml(entry, css, { images: new Map(), errors: new Map() });
  expect(checkExportHtml(page)).toEqual([]);
  expect(page).toContain('id="decisions"');
  expect(page).toContain("Selected");
  expect(page).toContain("Decided by");
  expect(page).toContain("Кнопку легко убрать в следующем выпуске");
  expect(page).toContain("Recommended");
  expect(page).toContain("Добавить кнопку повтора");
  expect(page).not.toContain("<button");
  expect(page).not.toContain("Send");
});

test("inlines a drawn diagram as a data URL instead of pointing at the board route", async () => {
  const entry = await entryFor([timedChoice(), decision]);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>Timer</text></svg>';
  const page = renderExportHtml(entry, css, { images: new Map([["timer-flow", svgDataUrl(svg)]]), errors: new Map() });
  expect(checkExportHtml(page)).toEqual([]);
  expect(page).toContain('id="diagrams"');
  expect(page).toContain('<img src="data:image/svg+xml');
  expect(page).toContain('alt="Timer flow"');
  expect(page).toContain("The timer turns off the lamp.");
  expect(page).not.toContain("/diagrams/");
});

test("shows a diagram without a picture instead of an empty figure", async () => {
  const entry = await entryFor([timedChoice()]);
  const page = renderExportHtml(entry, css, { images: new Map(), errors: new Map([["timer-flow", "No diagram type detected"]]) });
  expect(checkExportHtml(page)).toEqual([]);
  expect(page).toContain("Timer flow");
  expect(page).toContain("The timer turns off the lamp.");
  expect(page).toContain("flowchart LR; Timer --&gt; Lamp");
  expect(page).not.toContain("<img");
});

test("keeps link text without a path to the network instead of an anchor to another file", async () => {
  const linked = { ...research, conclusion: "Follow the [timer guide](https://example.com/timer) for the retry." };
  const entry = await entryFor([linked]);
  const page = renderExportHtml(entry, css, { images: new Map(), errors: new Map() });
  expect(checkExportHtml(page)).toEqual([]);
  expect(page).toContain("timer guide");
  expect(page).toContain("https://example.com/timer");
  expect(page).not.toContain('href="http');
  expect(page).not.toContain('href="/"');
  expect(page).toContain("<style>html{color:black}</style>");
  expect(page).toContain('http-equiv="Content-Security-Policy"');
  expect(page).toContain("default-src 'none'");
});

test("keeps markup in a link URL as text instead of writing it into the copy as tags", async () => {
  const url = "https://example.com/a<meta/http-equiv=refresh/content=0;url=https://example.net>";
  const linked = { ...research, conclusion: "Follow the [timer guide](" + url + ") for the retry." };
  const entry = await entryFor([linked]);
  const page = renderExportHtml(entry, css, { images: new Map(), errors: new Map() });
  expect(checkExportHtml(page)).toEqual([]);
  expect(page).not.toContain("<meta/http-equiv");
  expect(page).toContain("&lt;meta/http-equiv=refresh/content=0;url=https://example.net&gt;");
});

test("writes a bare link URL with a query once instead of repeating it after the text", async () => {
  const url = "https://example.com/timer?a=1&b=2";
  const linked = { ...research, conclusion: "See [" + url + "](" + url + ")." };
  const entry = await entryFor([linked]);
  const page = renderExportHtml(entry, css, { images: new Map(), errors: new Map() });
  expect(page.split("https://example.com/timer?a=1&amp;b=2").length - 1).toBe(1);
});

test("renders a brief body table and question instead of only the summary", async () => {
  const records = {
    schemaVersion: 1,
    type: "brief",
    reportId: "desk-light",
    version: 1,
    reportedAt: "2026-01-01T09:00:00Z",
    subject: "Desk light",
    ...lampOutline,
    scope: "Window desk",
    conclusion: "Keep the new lamp.",
    author: { kind: "agent", name: "Desk agent" },
    nextStep: null,
    limits: [],
    claims: [],
    evidence: [],
    questions: [{
      questionId: "bulb",
      question: "Which bulb stays?",
      options: [
        { optionId: "warm", label: "Warm", result: "Softer light." },
        { optionId: "cool", label: "Cool", result: "Brighter desk." },
      ],
      recommendation: { optionId: "warm", basis: "Softer light rests eyes." },
    }],
  };
  const table = "<table><caption>Desk</caption><thead><tr><th>Light</th><th>Result</th></tr></thead>" +
    "<tbody><tr><td>Warm</td><td>Soft</td></tr></tbody></table>";
  const source = "---\n" + JSON.stringify(records) + "\n---\n" + lampContextHtml + lampDiagramHtml + "<section><h2>Lamp</h2>" + table + "</section>\n";
  const brief = await Effect.runPromise(decodeBrief(source, "html"));
  const board = await Effect.runPromise(makeBoard([brief]));
  const entry = board.get("/reports/desk-light/1");
  if (!entry) throw new Error("Missing brief entry.");
  const page = renderExportHtml(entry, css, { images: new Map(), errors: new Map() });
  expect(checkExportHtml(page)).toEqual([]);
  expect(page).toContain('id="questions"');
  expect(page).toContain("Which bulb stays?");
  expect(page).toContain("Recommended");
  expect(page).toContain("<table");
  expect(page).toContain("Warm");
});

test("refuses scripts, handlers, forms and remote targets instead of passing the page through", () => {
  const shell = (body: string) =>
    '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">' +
    "</head><body>" + body + "</body></html>";
  expect(checkExportHtml(shell('<script src="/board.js"></script>'))).not.toEqual([]);
  expect(checkExportHtml(shell('<p onclick="evil()">Tap</p>'))).not.toEqual([]);
  expect(checkExportHtml(shell("<form action=/send></form>"))).not.toEqual([]);
  expect(checkExportHtml(shell('<img src="https://example.com/lamp.png">'))).not.toEqual([]);
  expect(checkExportHtml(shell('<p style="background:url(https://example.com/lamp.png)">Lamp</p>'))).not.toEqual([]);
  expect(checkExportHtml(shell('<a href="/reports/other/1">Other</a>'))).not.toEqual([]);
  expect(checkExportHtml(shell("<img/src/onerror=alert(1)>"))).not.toEqual([]);
  expect(checkExportHtml(shell("<img src=https://example.com/lamp.png>"))).not.toEqual([]);
  expect(checkExportHtml(shell("<img src='https://example.com/lamp.png'>"))).not.toEqual([]);
  expect(checkExportHtml(shell("<meta http-equiv=Refresh content=0;url=https://example.com>"))).not.toEqual([]);
  expect(checkExportHtml(shell("<p>Keep the lamp.</p>"))).toEqual([]);
});

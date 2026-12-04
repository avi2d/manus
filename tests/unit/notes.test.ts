import { expect, test } from "bun:test";
import { Effect } from "effect";
import { JSDOM } from "jsdom";
import { makeBoard, type Report } from "../../src/board.ts";
import { reportPage } from "../../src/board-pages.tsx";
import { renderExportHtml } from "../../src/export-page.tsx";
import { lampOutline, lampContext, lampDiagramPart } from "../fixtures/lamp-brief.ts";
import { decodeBrief } from "../../src/brief.ts";
import { checkNoteTarget, parseTargetInput, targetLabel } from "../../src/note-targets.ts";
import {
  checkDecisionOptions,
  createDraft,
  deliverDraft,
  discardDraft,
  emptyNotes,
  isChoiceLocked,
  notesFor,
  pendingNotes,
  postNoteAnswer,
  type SentNote,
} from "../../src/notes.ts";
import { decodeDocumentJson } from "../../src/schema.ts";
import choice from "../../examples/option-choice.json";
import research from "../../examples/research.json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function reportFor(sample: unknown): Promise<Report> {
  const document = await Effect.runPromise(decodeDocumentJson(JSON.stringify(sample)));
  if (document.type === "decision") throw new Error("Expected a report fixture.");
  return document;
}

async function lampBrief(caption: readonly unknown[] = [{ text: "Desk" }]): Promise<Report> {
  const records = {
    schemaVersion: 1,
    type: "brief",
    reportId: "desk-light",
    version: 1,
    reportedAt: "2026-01-01T09:00:00Z",
    subject: "Desk light",
    ...lampOutline,
    scope: "Window desk",
    conclusion: "Keep the lamp.",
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
  const row = (light: string) => ({
    tag: "tr",
    children: [{ tag: "td", children: [{ text: light }] }, { tag: "td", children: [{ text: "Checked" }] }],
  });
  const body = [lampContext, lampDiagramPart, {
    tag: "section",
    children: [
      { tag: "h2", children: [{ text: "Lamp" }] },
      {
        tag: "table",
        children: [
          { tag: "caption", children: caption },
          {
            tag: "thead",
            children: [{
              tag: "tr",
              children: [
                { tag: "th", children: [{ text: "Light" }] },
                { tag: "th", children: [{ text: "Result" }] },
              ],
            }],
          },
          { tag: "tbody", children: [row("Warm"), row("Cool")] },
        ],
      },
    ],
  }];
  return Effect.runPromise(decodeBrief(JSON.stringify({ records, body }), "json"));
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

test("accepts a section the revision shows instead of treating every name as a target", async () => {
  const report = await reportFor(research);
  expect(checkNoteTarget(report, { kind: "section", sectionId: "evidence" })).toBeUndefined();
});

test("refuses a section the revision hides instead of sending a note nowhere", async () => {
  const report = await reportFor(research);
  expect(checkNoteTarget(report, { kind: "section", sectionId: "quorum" })).toContain("quorum");
});

test("accepts a table row inside the option count instead of refusing a real cell", async () => {
  const report = await reportFor(choice);
  expect(checkNoteTarget(report, { kind: "table-row", table: "options", row: 1 })).toBeUndefined();
});

test("refuses a table row past the options instead of guessing a cell", async () => {
  const report = await reportFor(choice);
  expect(checkNoteTarget(report, { kind: "table-row", table: "options", row: 9 })).toBe(
    "The options table has 2 options, so option 9 is past the end.",
  );
});

test("labels an option-choice table target as an option instead of a row the board draws as a column", () => {
  const target = { kind: "table-row", table: "options", row: 1 } as const;
  expect(targetLabel(target, "option-choice")).toBe("Table options, option 1");
  expect(targetLabel({ kind: "table-row", table: "Desk", row: 2 }, "brief")).toBe("Table Desk, row 2");
});

test("refuses a table target on a report without tables instead of guessing a cell", async () => {
  const report = await reportFor(research);
  expect(checkNoteTarget(report, { kind: "table-row", table: "options", row: 1 })).toContain("no tables");
});

test("accepts a caption and row the brief body shows instead of refusing a real cell", async () => {
  const report = await lampBrief();
  expect(checkNoteTarget(report, { kind: "table-row", table: "Desk", row: 2 })).toBeUndefined();
});

test("refuses a row past the brief table instead of guessing a cell", async () => {
  const report = await lampBrief();
  expect(checkNoteTarget(report, { kind: "table-row", table: "Desk", row: 5 })).toBe(
    'Table "Desk" has 2 rows, so row 5 is past the end.',
  );
});

test("finds a brief table by its whole caption text instead of only its plain text pieces", async () => {
  const report = await lampBrief([{ tag: "em", children: [{ text: "Desk" }] }, { text: " readings " }]);
  const parsed = parseTargetInput("table-row", "Desk readings:2");
  if ("error" in parsed) throw new Error(parsed.error);
  expect(checkNoteTarget(report, parsed.target)).toBeUndefined();
});

test("keeps a colon inside a caption instead of refusing the table target", async () => {
  const report = await lampBrief([{ text: "Desk: lux" }]);
  const parsed = parseTargetInput("table-row", "Desk: lux:2");
  expect(parsed).toEqual({ target: { kind: "table-row", table: "Desk: lux", row: 2 } });
  if ("error" in parsed) throw new Error(parsed.error);
  expect(checkNoteTarget(report, parsed.target)).toBeUndefined();
});

test("reads a table target as table and row instead of splitting the name", () => {
  expect(parseTargetInput("table-row", "options:1")).toEqual({ target: { kind: "table-row", table: "options", row: 1 } });
  expect(parseTargetInput("table-row", "options")).toEqual({
    error: "Write the table target as table:row, such as options:1.",
  });
});

test("accepts a diagram the revision drew instead of refusing a known figure", async () => {
  const report = await reportFor(timedChoice());
  expect(checkNoteTarget(report, { kind: "diagram", diagramId: "timer-flow" })).toBeUndefined();
});

test("refuses a diagram the revision never drew instead of parking a note nowhere", async () => {
  const report = await reportFor(timedChoice());
  expect(checkNoteTarget(report, { kind: "diagram", diagramId: "stairwell" })).toContain("stairwell");
});

test("accepts the single question of an option choice instead of demanding an ID it never printed", async () => {
  const report = await reportFor(choice);
  expect(checkNoteTarget(report, { kind: "decision", questionId: "question" })).toBeUndefined();
});

test("refuses a decision target without a question instead of parking advice nowhere", async () => {
  const report = await reportFor(research);
  expect(checkNoteTarget(report, { kind: "decision", questionId: "bulb" })).toContain("asks no questions");
});

test("sends a retried key once instead of storing the note twice", async () => {
  const report = await reportFor(research);
  const first = createDraft(emptyNotes(), report, {
    draftId: "d-1",
    idempotencyKey: "k-1",
    reportId: "csv-export",
    version: 1,
    target: { kind: "section", sectionId: "evidence" },
    text: "Check the export run.",
    createdAt: "2026-01-01T09:00:00Z",
  });
  if ("error" in first) throw new Error(first.error);
  const sent = deliverDraft(first.store, report, "d-1", "k-1", "2026-01-01T09:01:00Z", false);
  if ("error" in sent) throw new Error(sent.error);
  const replay = deliverDraft(sent.store, report, "d-1", "k-1", "2026-01-01T09:02:00Z", false);
  if ("error" in replay) throw new Error(replay.error);
  expect(replay.store.notes["d-1"]).toEqual(sent.store.notes["d-1"]);
  expect(deliverDraft(replay.store, report, "d-1", "wrong-key", "2026-01-01T09:03:00Z", false)).toEqual({
    error: "The send key does not match the draft. Reload the revision.",
  });
  expect(notesFor(replay.store, "csv-export", 1).sent).toHaveLength(1);
  expect(pendingNotes(replay.store)).toHaveLength(1);
});

test("refuses a send with the wrong key instead of delivering a draft twice", async () => {
  const report = await reportFor(research);
  const first = createDraft(emptyNotes(), report, {
    draftId: "d-9",
    idempotencyKey: "k-9",
    reportId: "csv-export",
    version: 1,
    target: { kind: "section", sectionId: "evidence" },
    text: "Check the export run.",
    createdAt: "2026-01-01T09:00:00Z",
  });
  if ("error" in first) throw new Error(first.error);
  expect(deliverDraft(first.store, report, "d-9", "k-other", "2026-01-01T09:01:00Z", false)).toEqual({
    error: "The send key does not match the draft. Reload the revision.",
  });
});

test("drops a draft on discard instead of keeping a note nobody sends", async () => {
  const report = await reportFor(research);
  const first = createDraft(emptyNotes(), report, {
    draftId: "d-2",
    idempotencyKey: "k-2",
    reportId: "csv-export",
    version: 1,
    target: { kind: "section", sectionId: "evidence" },
    text: "Check the export run.",
    createdAt: "2026-01-01T09:00:00Z",
  });
  if ("error" in first) throw new Error(first.error);
  const dropped = discardDraft(first.store, "d-2");
  if ("error" in dropped) throw new Error(dropped.error);
  expect(notesFor(dropped.store, "csv-export", 1)).toEqual({ drafts: [], sent: [] });
});

test("stores a decision answer against the revision shown instead of the latest one", async () => {
  const loaded = await reportFor(choice);
  if (loaded.type !== "option-choice") throw new Error("Expected an option choice fixture.");
  const first = loaded;
  const created = createDraft(emptyNotes(), first, {
    draftId: "d-3",
    idempotencyKey: "k-3",
    reportId: "csv-retry",
    version: 1,
    target: { kind: "decision", questionId: "question" },
    text: "Which option ships?",
    createdAt: "2026-01-01T09:00:00Z",
  });
  if ("error" in created) throw new Error(created.error);
  const sent = deliverDraft(created.store, first, "d-3", "k-3", "2026-01-01T09:01:00Z", false);
  if ("error" in sent) throw new Error(sent.error);
  const answered = postNoteAnswer(sent.store, first, "d-3", {
    text: "Retry keeps the filter.",
    selectedOptionId: "retry",
    answeredAt: "2026-01-01T09:02:00Z",
  });
  if ("error" in answered) throw new Error(answered.error);
  expect(pendingNotes(answered.store)).toHaveLength(0);
  const second = { ...first, version: 2 };
  expect(postNoteAnswer(sent.store, second, "d-3", {
    text: "Retry keeps the filter.",
    selectedOptionId: "retry",
    answeredAt: "2026-01-01T09:03:00Z",
  })).toEqual({ error: "The note belongs to csv-retry version 1, not this revision." });
});

test("refuses an answer whose stored options left the revision instead of recording a stale choice", async () => {
  const loaded = await reportFor(choice);
  if (loaded.type !== "option-choice") throw new Error("Expected an option choice fixture.");
  const shown = loaded;
  const created = createDraft(emptyNotes(), shown, {
    draftId: "d-4",
    idempotencyKey: "k-4",
    reportId: "csv-retry",
    version: 1,
    target: { kind: "decision", questionId: "question" },
    text: "Which option ships?",
    createdAt: "2026-01-01T09:00:00Z",
  });
  if ("error" in created) throw new Error(created.error);
  const sent = deliverDraft(created.store, shown, "d-4", "k-4", "2026-01-01T09:01:00Z", false);
  if ("error" in sent) throw new Error(sent.error);
  const relabeled: unknown = JSON.parse(JSON.stringify(choice));
  if (!isRecord(relabeled) || !Array.isArray(relabeled["options"])) {
    throw new Error("Expected options in the option choice fixture.");
  }
  const changed = await reportFor({
    ...relabeled,
    options: relabeled["options"].map((option) =>
      isRecord(option) && option["optionId"] === "retry" ? { ...option, label: "Retry with backoff" } : option),
  });
  const stored = sent.store.notes["d-4"];
  if (stored?.state !== "sent" || stored.options === undefined) throw new Error("Expected a sent note with options.");
  expect(checkDecisionOptions(changed, "question", stored.options)).toContain(
    "The stored options do not match csv-retry version 1",
  );
  expect(postNoteAnswer(sent.store, changed, "d-4", {
    text: "Retry keeps the filter.",
    selectedOptionId: "retry",
    answeredAt: "2026-01-01T09:02:00Z",
  })).toEqual({
    error: "The stored options do not match csv-retry version 1. Send a new note from the revision shown.",
  });
});

test("refuses Send when the stored options moved instead of delivering a stale decision", async () => {
  const loaded = await reportFor(choice);
  if (loaded.type !== "option-choice") throw new Error("Expected an option choice fixture.");
  const shown = loaded;
  const created = createDraft(emptyNotes(), shown, {
    draftId: "d-6",
    idempotencyKey: "k-6",
    reportId: "csv-retry",
    version: 1,
    target: { kind: "decision", questionId: "question" },
    text: "Which option ships?",
    createdAt: "2026-01-01T09:00:00Z",
  });
  if ("error" in created) throw new Error(created.error);
  const relabeled: unknown = JSON.parse(JSON.stringify(choice));
  if (!isRecord(relabeled) || !Array.isArray(relabeled["options"])) {
    throw new Error("Expected options in the option choice fixture.");
  }
  const changed = await reportFor({
    ...relabeled,
    options: relabeled["options"].map((option) =>
      isRecord(option) && option["optionId"] === "retry" ? { ...option, label: "Retry with backoff" } : option),
  });
  expect(deliverDraft(created.store, changed, "d-6", "k-6", "2026-01-01T09:01:00Z", false)).toEqual({
    error: "The stored options do not match csv-retry version 1. The draft is kept below.",
  });
  const retry = deliverDraft(created.store, shown, "d-6", "k-6", "2026-01-01T09:01:00Z", false);
  if ("error" in retry) throw new Error(retry.error);
  expect(retry.store.notes["d-6"]?.state).toBe("sent");
});

test("refuses Send when the section left the revision instead of sending to a missing anchor", async () => {
  const report = await reportFor(research);
  const created = createDraft(emptyNotes(), report, {
    draftId: "d-7",
    idempotencyKey: "k-7",
    reportId: "csv-export",
    version: 1,
    target: { kind: "section", sectionId: "decisions" },
    text: "Check the recorded decision.",
    createdAt: "2026-01-01T09:00:00Z",
  }, true);
  if ("error" in created) throw new Error(created.error);
  const refused = deliverDraft(created.store, report, "d-7", "k-7", "2026-01-01T09:01:00Z", false);
  if (!("error" in refused)) throw new Error("Expected Send to refuse a missing section.");
  expect(refused.error).toContain("The revision shows no section \"decisions\"");
  expect(refused.error).toContain("The draft is kept below.");
});

test("keeps a text answer on a comment note instead of asking the agent to choose", async () => {
  const report = await reportFor(research);
  const created = createDraft(emptyNotes(), report, {
    draftId: "d-5",
    idempotencyKey: "k-5",
    reportId: "csv-export",
    version: 1,
    target: { kind: "section", sectionId: "evidence" },
    text: "Check the export run.",
    createdAt: "2026-01-01T09:00:00Z",
  });
  if ("error" in created) throw new Error(created.error);
  const sent = deliverDraft(created.store, report, "d-5", "k-5", "2026-01-01T09:01:00Z", false);
  if ("error" in sent) throw new Error(sent.error);
  const answered = postNoteAnswer(sent.store, report, "d-5", {
    text: "The run matches the log.",
    answeredAt: "2026-01-01T09:02:00Z",
  });
  if ("error" in answered) throw new Error(answered.error);
  expect(notesFor(answered.store, "csv-export", 1).sent[0]?.answer?.text).toBe("The run matches the log.");
  expect(postNoteAnswer(sent.store, report, "d-5", {
    text: "The run matches the log.",
    selectedOptionId: "retry",
    answeredAt: "2026-01-01T09:02:00Z",
  })).toEqual({ error: "This note asks for text, not a selection. Post the answer without one." });
});

test("rejects nonexistent brief details but accepts rendered questions instead of orphaning notes", async () => {
  const report = await lampBrief();
  expect(checkNoteTarget(report, { kind: "section", sectionId: "details" })).toContain("no section");
  expect(checkNoteTarget(report, { kind: "section", sectionId: "questions" })).toBeUndefined();
  expect(checkNoteTarget(report, { kind: "section", sectionId: "context" })).toBeUndefined();
  expect(checkNoteTarget(report, { kind: "section", sectionId: "conclusion" })).toBeUndefined();
  if (report.type !== "brief") throw new Error("Expected brief.");
  expect(checkNoteTarget({ ...report, questions: [] }, { kind: "section", sectionId: "questions" })).toContain("no section");
});

test("accepts recorded decisions only when rendered instead of rejecting visible sections", async () => {
  const report = await lampBrief();
  expect(checkNoteTarget(report, { kind: "section", sectionId: "decisions" }, true)).toBeUndefined();
  expect(checkNoteTarget(report, { kind: "section", sectionId: "decisions" })).toContain("no section");
});

test("keeps reviewer proposals separate from agent selections in board and offline receipts", async () => {
  const report = await reportFor(choice);
  const created = createDraft(emptyNotes(), report, {
    draftId: "proposal", idempotencyKey: "proposal-key", reportId: report.reportId, version: report.version,
    target: { kind: "decision", questionId: "question" }, text: "Consider retry.", selectedOptionId: "retry",
    createdAt: "2026-01-01T09:00:00Z",
  });
  if ("error" in created) throw new Error(created.error);
  const sent = deliverDraft(created.store, report, "proposal", "proposal-key", "2026-01-01T09:01:00Z", false);
  if ("error" in sent) throw new Error(sent.error);
  const answered = postNoteAnswer(sent.store, report, "proposal", {
    text: "Need more data.", answeredAt: "2026-01-01T09:02:00Z",
  });
  if ("error" in answered) throw new Error(answered.error);
  const entry = [...(await Effect.runPromise(makeBoard([report]))).values()][0];
  if (!entry) throw new Error("Expected entry.");
  for (const store of [sent.store, answered.store]) {
    const revision = notesFor(store, report.reportId, report.version);
    for (const page of [
      reportPage(entry, undefined, { notes: revision, controls: true }),
      renderExportHtml(entry, "", { images: new Map(), errors: new Map() }, revision.sent),
    ]) {
      expect(page).toContain("Proposed selection: Добавить кнопку повтора");
      expect(page).not.toContain("Selected retry");
    }
  }
});

test("puts the agent answer and the waiting line inside the receipt values instead of loose in the list", async () => {
  const report = await reportFor(choice);
  const created = createDraft(emptyNotes(), report, {
    draftId: "receipt", idempotencyKey: "receipt-key", reportId: report.reportId, version: report.version,
    target: { kind: "section", sectionId: "details" }, text: "Check the retry cost.",
    createdAt: "2026-01-01T09:00:00Z",
  });
  if ("error" in created) throw new Error(created.error);
  const sent = deliverDraft(created.store, report, "receipt", "receipt-key", "2026-01-01T09:01:00Z", false);
  if ("error" in sent) throw new Error(sent.error);
  const answered = postNoteAnswer(sent.store, report, "receipt", {
    text: "Retry costs one request.", answeredAt: "2026-01-01T09:02:00Z",
  });
  if ("error" in answered) throw new Error(answered.error);
  const entry = [...(await Effect.runPromise(makeBoard([report]))).values()][0];
  if (!entry) throw new Error("Expected entry.");
  for (const [store, value] of [[sent.store, "Waiting for the agent answer."], [answered.store, "Retry costs one request."]] as const) {
    const page = reportPage(entry, undefined, { notes: notesFor(store, report.reportId, report.version), controls: false });
    const list = new JSDOM(page).window.document.querySelector("#note-receipt dl");
    if (!list) throw new Error("Expected the receipt list.");
    expect([...list.children].map((child) => child.tagName)).toEqual(["DIV", "DIV"]);
    const answer = [...list.querySelectorAll("dt")].find((term) => term.textContent === "Agent answer");
    expect(answer?.nextElementSibling?.tagName).toBe("DD");
    expect(answer?.nextElementSibling?.textContent).toContain(value);
  }
});

test("names a superseded revision instead of a sent choice as the reason a draft cannot be sent", async () => {
  const report = await lampBrief();
  const draft = (draftId: string) => ({
    draftId, idempotencyKey: draftId + "-key", reportId: report.reportId, version: report.version,
    target: { kind: "decision", questionId: "bulb" } as const, text: "", selectedOptionId: "cool",
    createdAt: "2026-01-01T09:00:00Z",
  });
  const saved = createDraft(emptyNotes(), report, draft("saved"));
  if ("error" in saved) throw new Error(saved.error);
  const draftText = (page: string) => {
    const card = new JSDOM(page).window.document.querySelector("#draft-saved");
    if (!card) throw new Error("Expected the draft card.");
    return { text: card.textContent, sendable: [...card.querySelectorAll("button")].some((button) => button.textContent === "Send") };
  };
  const superseded = (await Effect.runPromise(makeBoard([report, { ...report, version: 2 }]))).get("/reports/desk-light/1");
  if (superseded?.state.kind !== "superseded") throw new Error("Expected a superseded revision.");
  const closed = draftText(reportPage(superseded, undefined, { notes: notesFor(saved.store, report.reportId, 1), controls: true }));
  expect(closed.text).toContain("This revision is no longer open for choices.");
  expect(closed.text).not.toContain("A choice is already sent");
  expect(closed.sendable).toBe(false);

  const other = createDraft(saved.store, report, draft("other"));
  if ("error" in other) throw new Error(other.error);
  const sent = deliverDraft(other.store, report, "other", "other-key", "2026-01-01T09:01:00Z", false);
  if ("error" in sent) throw new Error(sent.error);
  const active = (await Effect.runPromise(makeBoard([report]))).get("/reports/desk-light/1");
  if (active?.state.kind !== "active") throw new Error("Expected an active revision.");
  const locked = draftText(reportPage(active, undefined, { notes: notesFor(sent.store, report.reportId, 1), controls: true }));
  expect(locked.text).toContain("A choice is already sent for this question.");
  expect(locked.sendable).toBe(false);
});

function sentChoice(noteId: string): SentNote {
  return {
    state: "sent",
    reportId: "csv-retry",
    version: 1,
    target: { kind: "decision", questionId: "question" },
    text: "Ship the retry.",
    questionId: "question",
    options: [
      { optionId: "manual", label: "Manual", result: "A person retries." },
      { optionId: "retry", label: "Retry", result: "The agent retries." },
    ],
    selectedOptionId: "retry",
    noteId,
    idempotencyKey: noteId + "-key",
    sentAt: "2026-01-01T09:01:00Z",
  };
}

test("locks a second choice after Send instead of reopening the question", () => {
  const sent = [sentChoice("n-1")];
  expect(isChoiceLocked(sent, { kind: "decision", questionId: "question" }, "manual")).toBe(true);
  expect(isChoiceLocked(sent, { kind: "decision", questionId: "question" }, "retry")).toBe(true);
});

test("keeps a text note sendable during the lock instead of blocking the change of mind", () => {
  const sent = [sentChoice("n-1")];
  expect(isChoiceLocked(sent, { kind: "decision", questionId: "question" }, undefined)).toBe(false);
});

test("keeps the sent choice locked after the reply instead of reopening a completed question", () => {
  const answered = {
    ...sentChoice("n-1"),
    answer: { text: "Retry keeps the filter.", answeredAt: "2026-01-01T09:02:00Z" },
  };
  expect(isChoiceLocked([answered], { kind: "decision", questionId: "question" }, "manual")).toBe(true);
});

test("leaves the next question open instead of locking the whole revision", () => {
  const sent = [sentChoice("n-1")];
  expect(isChoiceLocked(sent, { kind: "decision", questionId: "other" }, "manual")).toBe(false);
});

test("leaves section notes outside the lock instead of blocking comments on a locked question", () => {
  const sent = [sentChoice("n-1")];
  expect(isChoiceLocked(sent, { kind: "section", sectionId: "evidence" }, undefined)).toBe(false);
  expect(isChoiceLocked([], { kind: "section", sectionId: "evidence" }, undefined)).toBe(false);
});

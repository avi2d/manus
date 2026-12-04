import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { chromium } from "playwright-core";
import { JSDOM } from "jsdom";

import { lampContext, lampDiagramPart, lampOutline } from "../fixtures/lamp-brief.ts";
import { cli, withBoard } from "./support/board.ts";

const pilotFixture = fileURLToPath(new URL("../fixtures/malformed-quota-resets.html", import.meta.url));
const decodePublication = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  reportId: Schema.String, version: Schema.Int, path: Schema.String, url: Schema.String,
})));
const decodePilotPending = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.Struct({
  noteId: Schema.String, reportId: Schema.String, version: Schema.Int, questionId: Schema.String,
  selectedOptionId: Schema.optionalKey(Schema.String), text: Schema.String, sentAt: Schema.String,
}))));
const decodeReply = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  noteId: Schema.String, acceptedAt: Schema.String, answeredAt: Schema.String,
})));

function pilotCommand(...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

function runPilotCommand(...args: string[]): string {
  const result = pilotCommand(...args);
  if (result.code !== 0) throw new Error(result.stderr);
  return result.stdout;
}

test("rejects duplicate revisions without accepting invalid reports or overwriting revisions", () => {
  const scratch = mkdtempSync(join(tmpdir(), "manus-publish-"));
  try {
    const directory = join(scratch, "reports");
    const first = decodePublication(runPilotCommand("publish", pilotFixture, directory));
    const other = join(scratch, "other.html");
    const original = readFileSync(pilotFixture, "utf8");
    writeFileSync(other, original.replace("Keep quota measurements when the reset is unknown", "Changed after review"));
    const replacement = pilotCommand("publish", other, directory);
    expect(replacement.code).toBe(1);
    expect(replacement.stderr).toContain("Report revision already exists:");
    writeFileSync(other, "<p>No report records.</p>");
    expect(pilotCommand("publish", other, directory).code).toBe(1);
    expect(readFileSync(first.path, "utf8")).toBe(original);
    writeFileSync(other, original.replace('"version": 1', '"version": 2'));
    const second = decodePublication(runPilotCommand("publish", other, directory));
    expect(second.url).toBe("/reports/malformed-quota-resets/2");
    expect(readFileSync(first.path, "utf8")).toBe(original);
    expect(readdirSync(directory).sort()).toEqual([
      "malformed-quota-resets-v1.html", "malformed-quota-resets-v2.html",
    ]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test.each([
  { file: pilotFixture, question: "reset-policy", first: "keep-window", second: "fail-read" },
  { file: fileURLToPath(new URL("../../examples/option-choice.json", import.meta.url)), question: "question", first: "manual", second: "retry" },
])("refuses competing choices from stale drafts even after the agent replies: $question", async ({ file, question, first, second }) => {
  const scratch = mkdtempSync(join(tmpdir(), "manus-choice-lock-"));
  try {
    const directory = join(scratch, "reports");
    const published = decodePublication(runPilotCommand("publish", file, directory));
    const nextFile = join(scratch, file === pilotFixture ? "next.html" : "next.json");
    writeFileSync(nextFile, readFileSync(file, "utf8").replace('"version": 1', '"version": 2'));
    const next = decodePublication(runPilotCommand("publish", nextFile, directory));
    await withBoard(directory, async (base) => {
      const fields = { report: published.reportId, version: String(published.version) };
      const post = (path: string, values: Record<string, string>) => fetch(new URL(path, base), {
        method: "POST", redirect: "manual", headers: { Origin: base.origin },
        body: new URLSearchParams({ ...fields, ...values }),
      });
      const save = (selected: string, fromQuestion = "") => post("/notes/drafts", {
        kind: "decision", target: question, selected, text: "", "from-question": fromQuestion,
      });
      const sendForms = async (revisionUrl = published.url) => {
        const response = await fetch(new URL(revisionUrl, base));
        const dom = new JSDOM(await response.text());
        try {
          return Array.from(dom.window.document.querySelectorAll('form[action="/notes/sends#notes"]')).map((form) => {
            const draft = form.querySelector<HTMLInputElement>('input[name="draft"]')?.value;
            const key = form.querySelector<HTMLInputElement>('input[name="key"]')?.value;
            if (!draft || !key) throw new Error("Send form needs a draft and a key.");
            return { draft, key };
          });
        } finally {
          dom.window.close();
        }
      };
      expect((await save(first)).status).toBe(303);
      expect((await save(second, file === pilotFixture ? "yes" : "")).status).toBe(303);
      const [original, stale] = await sendForms();
      if (!original || !stale) throw new Error("Both tabs need a saved draft.");
      expect((await post("/notes/sends", original)).status).toBe(303);
      expect((await post("/notes/sends", stale)).status).toBe(400);
      expect((await post("/notes/sends", { ...stale, version: "2" })).status).toBe(400);
      expect((await post("/notes/sends", original)).status).toBe(303);
      expect((await save(second)).status).toBe(400);
      expect((await save(second, "yes")).status).toBe(400);
      expect(await sendForms()).toEqual([]);
      const pending = decodePilotPending(runPilotCommand("notes", "pending", directory));
      expect(pending).toHaveLength(1);
      const [note] = pending;
      if (!note) throw new Error("The original choice must remain pending.");
      expect(note.selectedOptionId).toBe(first);
      expect((await post("/notes/drafts", {
        version: "2", kind: "decision", target: question, selected: second, text: "",
      })).status).toBe(303);
      const [nextChoice] = await sendForms(next.url);
      if (!nextChoice) throw new Error("Another revision must remain sendable.");
      expect((await post("/notes/sends", { ...nextChoice, version: "2" })).status).toBe(303);
      expect((await post("/notes/drafts", {
        kind: "decision", target: question, text: "I changed my mind. Please discuss the other option.",
      })).status).toBe(303);
      const [textNote] = await sendForms();
      if (!textNote) throw new Error("A text note must remain sendable during the choice lock.");
      expect((await post("/notes/sends", textNote)).status).toBe(303);
      runPilotCommand("notes", "answer", directory, "--note", note.noteId, "--text", "Choice received.");
      expect((await post("/notes/sends", stale)).status).toBe(400);
      expect((await post("/notes/sends", original)).status).toBe(303);
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 60000);

test("publishes a report and returns one decision receipt instead of losing or duplicating a failed Send", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "manus-pilot-"));
  try {
    const directory = join(scratch, "reports");
    const published = decodePublication(runPilotCommand("publish", pilotFixture, directory));
    expect(published).toMatchObject({
      reportId: "malformed-quota-resets",
      version: 1,
      url: "/reports/malformed-quota-resets/1",
    });
    expect(readFileSync(published.path)).toEqual(readFileSync(pilotFixture));
    const pending = () => decodePilotPending(runPilotCommand("notes", "pending", directory));
    const reply = "Received your choice. No parser change was made.";
    await withBoard(directory, async (base) => {
      const browser = await chromium.launch({ channel: "chrome" });
      try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        const url = new URL(published.url, base).href;
        await page.goto(url);
        const radio = page.getByRole("radio", { name: "Keep the window and report an unknown reset" });
        expect(await page.getByRole("radio", { checked: true }).count()).toBe(0);
        await radio.check();
        await page.getByRole("button", { name: "Save decision draft" }).click();
        await page.waitForURL(url + "#notes");
        expect(pending()).toEqual([]);

        const send = page.getByRole("button", { name: "Send", exact: true });
        const form = page.locator("form").filter({ has: send });
        const sendData = await form.evaluate((element) => {
          if (!(element instanceof HTMLFormElement)) throw new Error("Send needs a form.");
          const fields = new URLSearchParams();
          for (const [name, value] of new FormData(element)) {
            if (typeof value === "string") fields.append(name, value);
          }
          return fields.toString();
        });
        const clickSend = async () => {
          const [response] = await Promise.all([
            page.waitForResponse((candidate) =>
              new URL(candidate.url()).pathname === "/notes/sends" && candidate.request().method() === "POST"),
            send.click(),
          ]);
          return response.status();
        };
        const lock = join(directory, ".manus-notes", "write.lock");
        mkdirSync(lock);
        try {
          expect(await clickSend()).toBe(500);
          expect(await page.getByRole("alert").textContent()).toContain("Cannot lock the notes");
          expect(await page.getByText("Proposed selection: Keep the window and report an unknown reset").count()).toBe(1);
          expect(pending()).toEqual([]);
        } finally {
          rmSync(lock, { recursive: true });
        }

        await page.goto(url);
        expect(await clickSend()).toBe(303);
        await page.waitForURL(url + "#notes");
        expect(await send.count()).toBe(0);
        await page.reload();
        expect(await page.getByRole("radio").count()).toBe(0);
        expect(await page.getByText("Sent: Keep the window and report an unknown reset", { exact: true }).count()).toBe(1);
        expect(await page.getByRole("button", { name: "Save decision draft" }).count()).toBe(0);
        const [note] = pending();
        if (!note) throw new Error("Send did not deliver the choice.");
        expect(note).toMatchObject({
          reportId: "malformed-quota-resets", version: 1, questionId: "reset-policy", selectedOptionId: "keep-window", text: "",
        });
        const replay = await fetch(new URL("/notes/sends", base), {
          method: "POST", redirect: "manual", headers: { Origin: base.origin },
          body: new URLSearchParams(sendData),
        });
        expect(replay.status).toBe(303);
        expect(pending()).toEqual([note]);

        const receipt = decodeReply(runPilotCommand("notes", "answer", directory, "--note", note.noteId, "--text", reply));
        expect(receipt.noteId).toBe(note.noteId);
        expect(receipt.acceptedAt).toBe(note.sentAt);
        expect(pending()).toEqual([]);
        await page.reload();
        expect(await page.getByText("Completed", { exact: true }).count()).toBe(1);
        expect(await page.getByRole("radio").count()).toBe(0);
        expect(await page.getByRole("button", { name: "Save decision draft" }).count()).toBe(0);
        const card = page.locator("#note-" + note.noteId);
        expect(await card.getByText(reply, { exact: true }).count()).toBe(1);
        const timestamps = await card.locator("time").evaluateAll((items) => items.map((item) => item.getAttribute("datetime")));
        expect(timestamps).toEqual([receipt.acceptedAt, receipt.answeredAt]);
      } finally {
        await browser.close();
      }
    });
    const offline = join(scratch, "copy.html");
    runPilotCommand("export", published.reportId, directory, "--out", offline);
    const copy = readFileSync(offline, "utf8");
    expect(copy).toContain(reply);
    expect(copy).toContain("Proposed selection: Keep the window and report an unknown reset");
    expect(copy).not.toContain("<form");
    expect(copy).not.toContain("<button");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 60000);

function decisionBrief(reportId: string, version: number) {
  const options = [
    { optionId: "keep", label: "Keep it", result: "Leave it in place." },
    { optionId: "move", label: "Move it", result: "Put it on the other desk." },
  ];
  const recommendation = { optionId: "keep", basis: "The cable reaches this desk." };
  return {
    records: {
      ...lampOutline, schemaVersion: 1, type: "brief", reportId, version,
      subject: "Desk lights", scope: "One desk", conclusion: "The timer works.",
      author: { kind: "agent", name: "Desk agent" }, nextStep: null, limits: [], claims: [], evidence: [],
      questions: [
        { questionId: "lamp", question: "Where should the lamp go?", options, recommendation },
        { questionId: "timer", question: "Where should the timer go?", options, recommendation },
        { questionId: "cable", question: "Where should the cable go?", options, recommendation },
      ],
    },
    body: [lampContext, lampDiagramPart],
  };
}

test("sends only open recommendations once, keeps an unsent draft, and does not complete a revision before its last reply", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "manus-decision-review-"));
  try {
    const directory = join(scratch, "reports");
    mkdirSync(directory);
    writeFileSync(join(directory, "desk.report.json"), JSON.stringify(decisionBrief("desk", 1)));
    writeFileSync(join(directory, "other.report.json"), JSON.stringify(decisionBrief("other", 1)));
    await withBoard(directory, async (base) => {
      const browser = await chromium.launch({ channel: "chrome" });
      try {
        const page = await browser.newPage();
        const route = new URL("/reports/desk/1", base).href;
        const pending = () => decodePilotPending(runPilotCommand("notes", "pending", directory));
        const answer = (questionId: string, reply: string) => {
          const note = pending().find((candidate) => candidate.reportId === "desk" && candidate.questionId === questionId);
          if (!note) throw new Error("No sent choice for " + questionId);
          runPilotCommand("notes", "answer", directory, "--note", note.noteId, "--text", reply);
        };
        const batch = page.getByRole("button", { name: "Do all as recommended", exact: true });
        async function submit(button: ReturnType<typeof page.getByRole>, path: string) {
          const response = page.waitForResponse((candidate) => new URL(candidate.url()).pathname === path);
          await button.click();
          expect((await response).status()).toBe(303);
          await page.waitForURL(route + "#notes");
        }
        async function saveIndividual(questionId: string) {
          const question = page.locator("#question-" + questionId);
          await question.getByRole("radio", { name: "Move it" }).check();
          await submit(question.getByRole("button", { name: "Save decision draft" }), "/notes/drafts");
        }
        async function sendDraft() {
          await submit(page.getByRole("button", { name: "Send", exact: true }), "/notes/sends");
        }
        async function sendIndividual(questionId: string) {
          await saveIndividual(questionId);
          await sendDraft();
        }
        async function checkWaitScope() {
          await page.goto(new URL("/reports/other/1", base).href);
          await batch.click();
          await page.waitForURL((url) => url.pathname === "/reports/other/1" && url.searchParams.has("recommendations"));
          expect(pending().map(({ reportId, questionId, selectedOptionId }) => [reportId, questionId, selectedOptionId])).toEqual([
            ["other", "lamp", "keep"], ["other", "timer", "keep"], ["other", "cable", "keep"],
          ]);
          expect(runPilotCommand("notes", "wait", directory, "--timeout", "1")).toBe(runPilotCommand("notes", "pending", directory));
          expect(runPilotCommand("notes", "wait", directory, "--report", "desk", "--timeout", "1").trim()).toBe("[]");
        }

        async function checkCompleted() {
          await page.goto(route);
          expect(await page.getByText("Completed", { exact: true }).count()).toBe(1);
          expect(await page.getByText("3 of 3 answered", { exact: true }).count()).toBe(1);
          expect(await page.getByRole("radio").count()).toBe(0);
          expect(await batch.count()).toBe(0);
          await page.goto(base.href);
          const completed = page.getByRole("region", { name: "Inactive" });
          expect(await completed.getByText("Completed", { exact: true }).count()).toBe(1);
          await completed.getByText("Choices and agent replies", { exact: true }).click();
          expect(await completed.getByText("Chosen by: Local reviewer", { exact: true }).count()).toBe(3);
          expect(await completed.getByText("The cable moves.", { exact: true }).count()).toBe(1);
        }

        async function checkSkipped() {
          await page.getByText("Skipped", { exact: true }).waitFor();
          expect(await page.getByText("Skipped", { exact: true }).count()).toBe(1);
          expect(await page.getByText("Already sent: Where should the lamp go?").count()).toBe(1);
          expect(await page.getByText("Your draft is not sent yet: Where should the cable go?").count()).toBe(1);
          expect(await page.getByText("Sent: Move it", { exact: true }).count()).toBe(1);
        }
        async function sendSavedCable() {
          await page.goto(route);
          await sendDraft();
          expect(pending().find(({ reportId, questionId }) => reportId === "desk" && questionId === "cable")?.selectedOptionId)
            .toBe("move");
          await page.goto(route);
          expect(await page.getByText("Completed", { exact: true }).count()).toBe(0);
        }
        async function checkChangeOfMind() {
          await page.goto(route);
          const newNote = page.locator('form[action="/notes/drafts"]');
          await newNote.locator('select[name="kind"]').selectOption("decision");
          await newNote.locator('input[name="target"]').fill("lamp");
          await newNote.locator('textarea[name="text"]').fill("Keep the lamp here after all.");
          await submit(newNote.getByRole("button", { name: "Save draft" }), "/notes/drafts");
          await sendDraft();
          await page.goto(route);
          expect(await page.getByText("Completed", { exact: true }).count()).toBe(0);
          expect(await page.getByText("3 of 3 answered", { exact: true }).count()).toBe(1);
          await page.goto(base.href);
          const deskRow = 'a[href="/reports/desk/1"]';
          expect(await page.getByRole("region", { name: "Active" }).locator(deskRow).count()).toBe(1);
          expect(await page.getByRole("region", { name: "Inactive" }).locator(deskRow).count()).toBe(0);
        }

        await checkWaitScope();
        await page.goto(route);
        await sendIndividual("lamp");
        answer("lamp", "The lamp moves.");
        await page.goto(route);
        await saveIndividual("cable");
        expect(await page.getByText("Your draft is not sent yet: Where should the cable go?").count()).toBe(1);
        const request = page.waitForRequest((candidate) => candidate.method() === "POST" &&
          new URL(candidate.url()).pathname === "/notes/recommendations");
        const waiter = Bun.spawn([process.execPath, cli, "notes", "wait", directory, "--report", "desk", "--timeout", "8"], {
          stdout: "pipe", stderr: "pipe",
        });
        try {
          await Bun.sleep(400);
          expect(waiter.exitCode).toBeNull();
          await batch.click();
          const payload = (await request).postData();
          if (!payload) throw new Error("The recommendation form submitted no body.");
          expect(await waiter.exited).toBe(0);
          const received = decodePilotPending(await new Response(waiter.stdout).text());
          expect(received).toEqual(pending().filter(({ reportId }) => reportId === "desk"));
          expect(received.map(({ questionId, selectedOptionId }) => [questionId, selectedOptionId])).toEqual([["timer", "keep"]]);
          await checkSkipped();
          const replay = await fetch(new URL("/notes/recommendations", base), {
            method: "POST", redirect: "manual", headers: { Origin: base.origin },
            body: new URLSearchParams(payload),
          });
          expect(replay.status).toBe(303);
          expect(pending().filter(({ reportId }) => reportId === "desk")).toEqual([...received]);
          answer("timer", "The timer stays.");
          expect((await fetch(route).then((response) => response.text()))).toContain("2 of 3 answered");
          await sendSavedCable();
          answer("cable", "The cable moves.");
          await checkCompleted();
          await checkChangeOfMind();
          answer("lamp", "The lamp stays.");
          await checkCompleted();
        } finally {
          if (waiter.exitCode === null) waiter.kill();
          await waiter.exited;
        }
      } finally {
        await browser.close();
      }
    });
    const offline = join(scratch, "desk.html");
    runPilotCommand("export", "desk", directory, "--out", offline);
    const copy = new JSDOM(readFileSync(offline, "utf8"));
    try {
      const document = copy.window.document;
      expect(document.body.textContent).toContain("Completed");
      expect(document.querySelector("#question-cable")?.textContent).toContain("The cable moves.");
      expect(document.querySelector("form")).toBeNull();
    } finally {
      copy.window.close();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 60000);

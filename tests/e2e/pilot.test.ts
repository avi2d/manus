import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { chromium } from "playwright-core";

import { cli, withBoard } from "./support/board.ts";

const pilotFixture = fileURLToPath(new URL("../fixtures/malformed-quota-resets.html", import.meta.url));
const decodePublication = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  reportId: Schema.String, version: Schema.Int, path: Schema.String, url: Schema.String,
})));
const decodePilotPending = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.Struct({
  noteId: Schema.String, reportId: Schema.String, version: Schema.Int, questionId: Schema.String,
  selectedOptionId: Schema.String, text: Schema.String, sentAt: Schema.String,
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

test("refuses invalid reports and same-revision replacements instead of changing what the board can read", () => {
  const scratch = mkdtempSync(join(tmpdir(), "manus-publish-"));
  try {
    const directory = join(scratch, "reports");
    const first = decodePublication(runPilotCommand("publish", pilotFixture, directory));
    const other = join(scratch, "other.html");
    const original = readFileSync(pilotFixture, "utf8");
    writeFileSync(other, original.replace("Malformed absolute quota resets", "Changed after review"));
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
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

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
          expect(await page.getByRole("status").textContent()).toContain("Cannot lock the notes");
          expect(await page.getByText("Proposed selection: Keep the window and report an unknown reset").count()).toBe(1);
          expect(pending()).toEqual([]);
        } finally {
          rmSync(lock, { recursive: true });
        }

        await page.goto(url);
        expect(await clickSend()).toBe(303);
        await page.waitForURL(url + "#notes");
        expect(await send.count()).toBe(0);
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

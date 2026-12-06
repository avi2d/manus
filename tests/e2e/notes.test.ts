import { expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { JSDOM } from "jsdom";
import lampBrief from "../../examples/briefs/lamp-timer.report.json";
import choice from "../../examples/option-choice.json";

import { cli, withBoard } from "./support/board.ts";

function draftForm(base: URL, note: string, kind = "decision", target = "question", selected = "retry") {
  const form = new URLSearchParams({
    report: "csv-retry",
    version: "1",
    kind,
    target,
    text: note,
    selected,
  });
  return { body: form.toString(), headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: base.origin } };
}

function sendFields(page: string): { draft: string; key: string } {
  const dom = new JSDOM(page);
  try {
    const form = dom.window.document.querySelector('form[action="/notes/sends#notes"]');
    const draft = form?.querySelector<HTMLInputElement>('input[name="draft"]')?.value;
    const key = form?.querySelector<HTMLInputElement>('input[name="key"]')?.value;
    if (!draft || !key) throw new Error("The page has no Send form with a draft and a key.");
    return { draft, key };
  } finally {
    dom.window.close();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function pendingList(output: string): Array<{ noteId: string; text: string }> {
  const parsed: unknown = JSON.parse(output);
  if (!Array.isArray(parsed)) throw new Error("The agent fetch returned no list.");
  return parsed.map((item) => {
    if (!isRecord(item) || typeof item["noteId"] !== "string" || typeof item["text"] !== "string") {
      throw new Error("The agent fetch returned no note.");
    }
    return { noteId: item["noteId"], text: item["text"] };
  });
}

async function html(base: URL, path: string): Promise<string> {
  const response = await fetch(new URL(path, base));
  expect(response.status).toBe(200);
  return response.text();
}

function cliNotes(args: readonly string[], directory: string) {
  return Bun.spawnSync([process.execPath, cli, "notes", ...args, directory], {
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("drafts a note and sends it once instead of duplicating a retried send", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-notes-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    await withBoard(directory, async (base) => {
      const route = "/reports/csv-retry/1";
      const before = await html(base, route);
      expect(before).toContain('id="notes"');
      expect(before).toContain("No sent notes on this revision.");
      expect(before).toContain("<form");
      const created = await fetch(new URL("/notes/drafts", base), {
        method: "POST",
        redirect: "manual",
        ...draftForm(base, "Which option ships?", "decision", "question", ""),
      });
      expect(created.status).toBe(303);
      const withDraft = await html(base, route);
      expect(withDraft).toContain("Which option ships?");
      const { draft, key } = sendFields(withDraft);
      const sent = await fetch(new URL("/notes/sends", base), {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({ report: "csv-retry", version: "1", draft, key }).toString(),
        headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: base.origin },
      });
      expect(sent.status).toBe(303);
      const after = await html(base, route);
      expect(after).toContain("Which option ships?");
      expect(after).toContain("Sent");
      expect(after).not.toContain("Draft for");
      const replay = await fetch(new URL("/notes/sends", base), {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({ report: "csv-retry", version: "1", draft, key }).toString(),
        headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: base.origin },
      });
      expect(replay.status).toBe(303);
      const once = await html(base, route);
      expect(once.split("Which option ships?").length - 1).toBe(1);
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("keeps the draft on a failed send instead of losing the note", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-notes-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    await withBoard(directory, async (base) => {
      const route = "/reports/csv-retry/1";
      await fetch(new URL("/notes/drafts", base), {
        method: "POST",
        redirect: "manual",
        ...draftForm(base, "Check the reversibility line.", "section", "details", ""),
      });
      const withDraft = await html(base, route);
      const { draft, key } = sendFields(withDraft);
      mkdirSync(join(directory, ".manus-notes", "write.lock"));
      try {
        const failed = await fetch(new URL("/notes/sends", base), {
          method: "POST",
          redirect: "manual",
          body: new URLSearchParams({ report: "csv-retry", version: "1", draft, key }).toString(),
          headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: base.origin },
        });
        expect(failed.status).toBe(500);
        const page = await failed.text();
        expect(page).toContain("Cannot lock the notes");
        expect(page).toContain("Check the reversibility line.");
      } finally {
        rmSync(join(directory, ".manus-notes", "write.lock"), { recursive: true });
      }
      const kept = await html(base, route);
      expect(kept).toContain("Check the reversibility line.");
      expect(kept).toContain('name="draft"');
      const retried = await fetch(new URL("/notes/sends", base), {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({ report: "csv-retry", version: "1", draft, key }).toString(),
        headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: base.origin },
      });
      expect(retried.status).toBe(303);
      const after = await html(base, route);
      expect(after.split("Check the reversibility line.").length - 1).toBe(1);
      expect(after).toContain("Sent");
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("shows the receipt and the agent answer instead of leaving the send unanswered", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-notes-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    await withBoard(directory, async (base) => {
      const route = "/reports/csv-retry/1";
      await fetch(new URL("/notes/drafts", base), {
        method: "POST",
        redirect: "manual",
        ...draftForm(base, "Which option ships?", "decision", "question", ""),
      });
      const withDraft = await html(base, route);
      const { draft, key } = sendFields(withDraft);
      await fetch(new URL("/notes/sends", base), {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({ report: "csv-retry", version: "1", draft, key }).toString(),
        headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: base.origin },
      });
      const listed = cliNotes(["pending"], directory);
      expect(listed.exitCode).toBe(0);
      const notes = pendingList(listed.stdout.toString());
      expect(notes).toHaveLength(1);
      const noteId = notes[0]?.noteId;
      if (noteId === undefined) throw new Error("The agent fetch names no note.");
      expect(notes[0]?.text).toBe("Which option ships?");
      mkdirSync(join(directory, ".manus-notes", "write.lock"));
      try {
        const blocked = Bun.spawnSync(
          [process.execPath, cli, "notes", "answer", directory, "--note", noteId, "--text", "Retry keeps the filter."],
          { stdout: "pipe", stderr: "pipe" },
        );
        expect(blocked.exitCode).toBe(1);
        expect(blocked.stderr.toString()).toContain("Cannot post the answer: Cannot lock the notes");
        expect(pendingList(cliNotes(["pending"], directory).stdout.toString())).toHaveLength(1);
      } finally {
        rmSync(join(directory, ".manus-notes", "write.lock"), { recursive: true });
      }
      const answered = Bun.spawnSync(
        [process.execPath, cli, "notes", "answer", directory, "--note", noteId, "--text", "Retry keeps the filter.", "--select", "retry"],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(answered.exitCode).toBe(0);
      expect(answered.stdout.toString()).toContain("answeredAt");
      const receipt = await html(base, route);
      expect(receipt).toContain("Sent");
      expect(receipt).toContain("Retry keeps the filter.");
      expect(receipt).toContain("Selected retry");
      expect(pendingList(cliNotes(["pending"], directory).stdout.toString())).toHaveLength(0);
    });
    const out = join(directory, "copies", "copy.html");
    mkdirSync(join(directory, "copies"), { recursive: true });
    const exported = Bun.spawnSync([process.execPath, cli, "export", "csv-retry", directory, "--out", out], {
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(exported.exitCode).toBe(0);
    const copy = readFileSync(out, "utf8");
    expect(copy).toContain("Which option ships?");
    expect(copy).toContain("Retry keeps the filter.");
    expect(copy).not.toContain("<form");
    expect(copy).not.toContain("<button");
    expect(copy).not.toContain("Send");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);

test("refuses an answer for stale options instead of recording against the shown revision", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-notes-"));
  const sendDraft = async (base: URL): Promise<string> => {
    await fetch(new URL("/notes/drafts", base), {
      method: "POST",
      redirect: "manual",
      ...draftForm(base, "Which option ships?", "decision", "question", ""),
    });
    const route = "/reports/csv-retry/1";
    const withDraft = await html(base, route);
    const { draft, key } = sendFields(withDraft);
    const sent = await fetch(new URL("/notes/sends", base), {
      method: "POST",
      redirect: "manual",
      body: new URLSearchParams({ report: "csv-retry", version: "1", draft, key }).toString(),
      headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: base.origin },
    });
    expect(sent.status).toBe(303);
    const listed = cliNotes(["pending"], directory);
    expect(listed.exitCode).toBe(0);
    const found = pendingList(listed.stdout.toString())[0]?.noteId;
    if (found === undefined) throw new Error("The agent fetch names no note.");
    return found;
  };
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    let noteId = "";
    await withBoard(directory, async (base) => {
      noteId = await sendDraft(base);
    });
    const changed = {
      ...choice,
      options: choice.options.map((option) =>
        option.optionId === "retry" ? { ...option, label: "Retry with backoff" } : option),
    };
    writeFileSync(join(directory, "report.json"), JSON.stringify(changed));
    await withBoard(directory, async (base) => {
      const refused = Bun.spawnSync(
        [process.execPath, cli, "notes", "answer", directory, "--note", noteId, "--text", "Retry keeps the filter.", "--select", "retry"],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(refused.exitCode).toBe(1);
      expect(refused.stderr.toString()).toContain("The stored options do not match csv-retry version 1.");
      expect(await html(base, "/reports/csv-retry/1")).toContain("Waiting for the agent answer.");
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);

test("refuses Send after the options moved instead of delivering a stale draft", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-notes-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    const route = "/reports/csv-retry/1";
    let draft = "";
    let key = "";
    await withBoard(directory, async (base) => {
      await fetch(new URL("/notes/drafts", base), {
        method: "POST",
        redirect: "manual",
        ...draftForm(base, "Which option ships?", "decision", "question", ""),
      });
      const withDraft = await html(base, route);
      ({ draft, key } = sendFields(withDraft));
    });
    const changed = {
      ...choice,
      options: choice.options.map((option) =>
        option.optionId === "retry" ? { ...option, label: "Retry with backoff" } : option),
    };
    writeFileSync(join(directory, "report.json"), JSON.stringify(changed));
    await withBoard(directory, async (base) => {
      const refused = await fetch(new URL("/notes/sends", base), {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({ report: "csv-retry", version: "1", draft, key }).toString(),
        headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: base.origin },
      });
      expect(refused.status).toBe(400);
      const refusal = await refused.text();
      expect(refusal).toContain("The stored options do not match csv-retry version 1.");
      expect(refusal).toContain("The draft is kept below.");
      expect(await html(base, route)).toContain("Which option ships?");
      expect(pendingList(cliNotes(["pending"], directory).stdout.toString())).toHaveLength(0);
    });
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    await withBoard(directory, async (base) => {
      const sent = await fetch(new URL("/notes/sends", base), {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({ report: "csv-retry", version: "1", draft, key }).toString(),
        headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: base.origin },
      });
      expect(sent.status).toBe(303);
      expect(await html(base, route)).toContain("Sent");
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);

test("submits browser note forms instead of rejecting the board's own origin", async () => {
  const directory = mkdtempSync(join(process.cwd(), ".notes-browser-test-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    await withBoard(directory, async (base) => {
      const browser = await chromium.launch({ channel: "chrome" });
      try {
        const page = await browser.newPage();
        const submit = async (
          action: "/notes/drafts" | "/notes/sends" | "/notes/discards",
          button: "Save draft" | "Send" | "Discard",
          status: 303 | 400 = 303,
        ) => {
          const [response] = await Promise.all([
            page.waitForResponse((candidate) =>
              new URL(candidate.url()).pathname === action && candidate.request().method() === "POST"),
            page.getByRole("button", { name: button, exact: true }).click(),
          ]);
          expect(response.status()).toBe(status);
        };
        await page.goto(new URL("/reports/csv-retry/1", base).href);
        await page.getByLabel("Target", { exact: true }).fill("missing-section");
        await page.getByLabel("Note", { exact: true }).fill("Keep the browser draft.");
        await submit("/notes/drafts", "Save draft", 400);
        expect(await page.getByRole("alert").textContent()).toContain("missing-section");
        expect(await page.locator('section[aria-labelledby=notes] textarea[name=text]').inputValue()).toBe("Keep the browser draft.");
        await page.getByLabel("Target", { exact: true }).fill("details");
        await submit("/notes/drafts", "Save draft");
        expect(await page.getByRole("button", { name: "Send", exact: true }).count()).toBe(1);
        await page.reload();
        await submit("/notes/sends", "Send");
        expect(await page.getByText("Receipt", { exact: true }).count()).toBe(1);
        expect(await page.getByRole("button", { name: "Send", exact: true }).count()).toBe(0);
        await page.getByLabel("Target", { exact: true }).fill("details");
        await page.getByLabel("Note", { exact: true }).fill("Discard the browser draft.");
        await submit("/notes/drafts", "Save draft");
        await submit("/notes/discards", "Discard");
        expect(await page.getByText("Discard the browser draft.", { exact: true }).count()).toBe(0);
        expect(await page.getByText("Keep the browser draft.", { exact: true }).count()).toBe(1);
      } finally {
        await browser.close();
      }
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);

test("sends a brief diagram note on the shown revision instead of rejecting or moving it", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-diagram-notes-"));
  const [context, diagram] = lampBrief.body;
  try {
    writeFileSync(join(directory, "lamp-v1.report.json"), JSON.stringify(lampBrief));
    writeFileSync(join(directory, "lamp-v2.report.json"), JSON.stringify({
      records: { ...lampBrief.records, version: 2 },
      body: [context, { tag: "section", children: [diagram] }],
    }));
    await withBoard(directory, async (base) => {
      const browser = await chromium.launch({ channel: "chrome" });
      try {
        const page = await browser.newPage();
        const first = new URL("/reports/lamp-timer-json/1", base);
        const second = new URL("/reports/lamp-timer-json/2", base);
        const addNote = page.locator("figure").getByRole("link", { name: "Add review note" });
        const target = page.getByLabel("Target", { exact: true });
        const note = "Does the timer cut power?";
        await page.goto(first.href);
        await addNote.click();
        expect(await page.getByLabel("Target kind").inputValue()).toBe("diagram");
        expect(await target.inputValue()).toBe("body-1");
        await page.getByLabel("Note", { exact: true }).fill(note);
        await page.getByRole("button", { name: "Save draft", exact: true }).click();
        await page.getByRole("heading", { name: "Draft for Diagram body-1", exact: true }).waitFor();
        await page.goto(second.href);
        await addNote.click();
        expect(await target.inputValue()).toBe("body-1.0");
        expect(await page.getByText(note, { exact: true }).count()).toBe(0);
        await page.goto(first.href);
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await page.getByRole("heading", { name: "Diagram body-1", exact: true }).waitFor();
        expect(await page.getByText("Receipt", { exact: true }).isVisible()).toBe(true);
        const listed = cliNotes(["pending"], directory);
        expect(listed.exitCode).toBe(0);
        expect(JSON.parse(listed.stdout.toString())).toMatchObject([
          { reportId: "lamp-timer-json", version: 1, target: { kind: "diagram", diagramId: "body-1" }, text: note },
        ]);
      } finally {
        await browser.close();
      }
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);

test("sends the keyboard-selected option instead of the first option on a script-free brief", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-keyboard-notes-"));
  try {
    copyFileSync(new URL("../../examples/briefs/export-retry.html", import.meta.url), join(directory, "export-retry.html"));
    await withBoard(directory, async (base) => {
      const browser = await chromium.launch({ channel: "chrome" });
      try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        await page.goto(new URL("/reports/export-retry/1", base).href);
        expect(await page.locator("script").count()).toBe(0);
        const first = page.getByRole("radio", { name: "Keep filters" });
        await first.focus();
        await page.keyboard.press("Space");
        await page.keyboard.press("ArrowDown");
        const second = page.getByRole("radio", { name: "Reset filters" });
        expect(await second.isChecked()).toBe(true);
        await page.waitForFunction(() => document.activeElement?.matches(":focus-visible") === true &&
          getComputedStyle(document.activeElement).boxShadow.includes("0px 0px 3px"));
        expect(await second.evaluate((radio) => radio === document.activeElement)).toBe(true);
        await page.keyboard.press("Tab");
        const note = page.getByRole("textbox", { name: "Note (optional)", exact: true });
        expect(await note.evaluate((field) => field === document.activeElement)).toBe(true);
        await page.keyboard.type("Keep this decision note.");
        await page.keyboard.press("Tab");
        expect(await page.getByRole("button", { name: "Save decision draft" })
          .evaluate((button) => button === document.activeElement)).toBe(true);
        await Promise.all([page.waitForURL("**#notes"), page.keyboard.press("Enter")]);
        await page.reload();
        await page.getByRole("button", { name: "Send", exact: true }).press("Enter");
        await page.getByText("Receipt", { exact: true }).waitFor();
        expect(await page.getByText("Proposed selection: Reset filters", { exact: true }).isVisible()).toBe(true);
        expect(await page.getByText("Keep this decision note.", { exact: true }).isVisible()).toBe(true);
        expect(await page.getByRole("radio").count()).toBe(0);
      } finally {
        await browser.close();
      }
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);

test("rejects cross-site and originless note mutations instead of trusting a local Host", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-notes-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    await withBoard(directory, async (base) => {
      for (const action of ["drafts", "sends", "discards"]) {
        for (const origin of ["https://attacker.example", "null", undefined]) {
          const response = await fetch(new URL("/notes/" + action, base), {
            method: "POST", redirect: "manual",
            body: new URLSearchParams({ report: "csv-retry", version: "1", kind: "decision", target: "question", text: "Injected note" }),
            headers: origin === undefined ? {} : { Origin: origin },
          });
          expect(response.status).toBe(403);
        }
      }
      expect(await html(base, "/reports/csv-retry/1")).not.toContain("Injected note");
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("keeps review notes in view instead of scrolling to the top when discard fails", async () => {
  for (const width of [390, 1440]) {
    const directory = mkdtempSync(join(tmpdir(), "manus-discard-view-"));
    try {
      writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
      await withBoard(directory, async (base) => {
        await fetch(new URL("/notes/drafts", base), {
          method: "POST", ...draftForm(base, "Saved review note", "section", "details", ""),
        });
        const browser = await chromium.launch({ channel: "chrome" });
        try {
          const page = await browser.newPage({ viewport: { width, height: 900 } });
          await page.goto(new URL("/reports/csv-retry/1", base).href);
          mkdirSync(join(directory, ".manus-notes", "write.lock"));
          const [response] = await Promise.all([
            page.waitForResponse((candidate) => new URL(candidate.url()).pathname === "/notes/discards"),
            page.getByRole("button", { name: "Discard", exact: true }).click(),
          ]);
          expect(response.status()).toBe(500);
          const alert = page.getByRole("alert");
          expect(await alert.textContent()).toContain("Cannot lock the notes");
          expect(await page.getByText("Saved review note", { exact: true }).count()).toBe(1);
          for (const locator of [alert, page.getByText("Saved review note", { exact: true })]) {
            const box = await locator.boundingBox();
            if (!box) throw new Error("The review note or error has no visible box.");
            expect(box.y).toBeGreaterThanOrEqual(0);
            expect(box.y + box.height).toBeLessThanOrEqual(900);
          }
        } finally {
          await browser.close();
        }
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
}, 60000);

test("saves a new draft on Enter in Target instead of discarding the first saved draft", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-enter-draft-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    await withBoard(directory, async (base) => {
      await fetch(new URL("/notes/drafts", base), {
        method: "POST", ...draftForm(base, "Saved review note", "section", "details", ""),
      });
      const browser = await chromium.launch({ channel: "chrome" });
      try {
        const page = await browser.newPage();
        await page.goto(new URL("/reports/csv-retry/1", base).href);
        expect(await page.getByRole("button", { name: "Discard", exact: true }).count()).toBe(1);
        await page.getByLabel("Note", { exact: true }).fill("Typed review note");
        const target = page.getByLabel("Target", { exact: true });
        await target.fill("details");
        const [response] = await Promise.all([
          page.waitForResponse((candidate) => candidate.request().method() === "POST"),
          target.press("Enter"),
        ]);
        expect(new URL(response.url()).pathname).toBe("/notes/drafts");
        await page.waitForLoadState();
        expect(await page.getByText("Saved review note", { exact: true }).count()).toBe(1);
        expect(await page.getByText("Typed review note", { exact: true }).count()).toBe(1);
        expect(await page.getByRole("button", { name: "Discard", exact: true }).count()).toBe(2);
      } finally {
        await browser.close();
      }
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);

test("keeps typed fields on failed saves and names discard failures instead of losing review work", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-notes-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(choice));
    await withBoard(directory, async (base) => {
      const route = "/reports/csv-retry/1";
      await fetch(new URL("/notes/drafts", base), { method: "POST", ...draftForm(base, "Existing draft") });
      const { draft } = sendFields(await html(base, route));
      mkdirSync(join(directory, ".manus-notes", "write.lock"));
      try {
        const failed = await fetch(new URL("/notes/drafts", base), {
          method: "POST", ...draftForm(base, "Unsaved <review> text"),
        });
        expect(failed.status).toBe(500);
        const page = await failed.text();
        expect(page).toContain("Cannot lock the notes");
        expect(page).toContain("Unsaved &lt;review&gt; text");
        expect(page).toContain("Existing draft");
        expect(page).toContain('value="question"');
        expect(page).toContain('value="retry"');
        const discarded = await fetch(new URL("/notes/discards", base), {
          method: "POST", body: new URLSearchParams({ report: "csv-retry", version: "1", draft }),
          headers: { Origin: base.origin },
        });
        expect(discarded.status).toBe(500);
        expect(await discarded.text()).toContain("Existing draft");
      } finally {
        rmSync(join(directory, ".manus-notes", "write.lock"), { recursive: true });
      }
      const kept = await html(base, route);
      expect(kept).toContain("Existing draft");
      expect(kept).not.toContain("Unsaved");
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

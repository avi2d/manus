import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import choice from "../../examples/option-choice.json";
import { cli, withBoard } from "./support/board.ts";

function fields(html: string, action: string): URLSearchParams {
  const dom = new JSDOM(html);
  try {
    const form = dom.window.document.querySelector(`form[action="${action}"]`);
    if (!form) throw new Error("No form for " + action);
    return new URLSearchParams(Array.from(form.querySelectorAll("input[type=hidden]"), (input) => [
      input.getAttribute("name") ?? "", input.getAttribute("value") ?? "",
    ]));
  } finally {
    dom.window.close();
  }
}

const fakeInbox = `
fm_meta_get() { :; }
fm_meta_lock_path() { printf '%s.lock' "$1"; }
fm_task_inbox_lock_acquire() { mkdir "$1"; }
fm_lock_release() { rmdir "$1"; }
fm_backend_is_known() { [ "$1" = fixture ]; }
fm_backend_of_meta() { printf fixture; }
fm_backend_target_of_meta() { printf scratch:endpoint; }
fm_task_inbox_ring() { printf '%s\\n' "$2" >> "$FM_HOME/rings"; }
fm_task_inbox_write_idempotent() {
  local inbox="$1/$2.inbox" record
  mkdir -p "$inbox/handled"
  record="$inbox/$(printf '%s' "$3" | cksum | cut -d' ' -f1).msg"
  if [ ! -f "$record" ]; then
    printf 'schema=fm-task-inbox.v1\\nbody-terminator=1\\n--\\n%s\\n' "$3" > "$record"
  fi
  if [ -f "$FM_HOME/lose-confirmation" ]; then
    rm "$FM_HOME/lose-confirmation"
    return 1
  fi
  printf '%s' "$record"
}
`;

test("keeps a choice saved without FM_HOME out of notes pending instead of offering it for a reply", async () => {
  const reports = mkdtempSync(join(tmpdir(), "manus-firstmate-unset-"));
  const env = { ...process.env };
  delete env["FM_HOME"];
  delete env["MANUS_FIRSTMATE_INBOX_LIB"];
  try {
    writeFileSync(join(reports, "v1.json"), JSON.stringify({ ...choice, taskId: "example-task" }));
    await withBoard(reports, async (base) => {
      const post = (path: string, body: URLSearchParams) => fetch(new URL(path, base), {
        method: "POST", redirect: "manual", headers: { Origin: base.origin }, body,
      });
      const route = "/reports/csv-retry/1";
      expect((await post("/notes/drafts", new URLSearchParams({
        report: "csv-retry", version: "1", kind: "decision", target: "question", selected: "manual", text: "",
      }))).status).toBe(303);
      const send = fields(await (await fetch(new URL(route, base))).text(), "/notes/sends#notes");
      const failed = await post("/notes/sends", send);
      expect(failed.status).toBe(500);
      expect(await failed.text()).toContain("The choice was saved");
      const listed = Bun.spawnSync([process.execPath, cli, "notes", "pending", reports], { env });
      expect(listed.exitCode).toBe(0);
      expect(JSON.parse(listed.stdout.toString())).toEqual([]);
      const page = await (await fetch(new URL(route, base))).text();
      expect(page).toContain("0 of 1 answered");
      expect(page).toContain("Retry delivery");
    }, env);
  } finally {
    rmSync(reports, { recursive: true, force: true });
  }
}, 20000);

test("accepts the inbox worker's reply instead of rejecting it while confirmation is locked", async () => {
  const reports = mkdtempSync(join(tmpdir(), "manus-firstmate-reply-"));
  const home = join(reports, "home");
  const library = join(home, "inbox.sh");
  const lock = join(reports, ".manus-notes", "write.lock");
  const inbox = join(home, "state", "example-task.inbox");
  const revision = "/reports/csv-retry/2";
  try {
    mkdirSync(join(home, "state"), { recursive: true });
    writeFileSync(join(home, "state/example-task.meta"), "window=scratch:endpoint\n");
    writeFileSync(library, fakeInbox + `
fm_task_inbox_ring() {
  mkdir -- "${lock}"
  printf '%s\\n' "$2" >> "$FM_HOME/rings"
}
`);
    writeFileSync(join(reports, "v2.json"), JSON.stringify({ ...choice, version: 2, taskId: "example-task" }));
    await withBoard(reports, async (base) => {
      const view = async () => (await fetch(new URL(revision, base))).text();
      const response = await fetch(new URL("/notes/recommendations", base), {
        method: "POST", redirect: "manual", headers: { Origin: base.origin },
        body: fields(await view(), "/notes/recommendations#questions"),
      });
      expect(response.status).toBe(500);
      expect(await response.text()).toContain("Cannot lock the notes");
      expect(readFileSync(join(home, "rings"), "utf8")).toBe("scratch:endpoint\n");
      const [record] = readdirSync(inbox).filter((name) => name.endsWith(".msg"));
      if (!record) throw new Error("Missing inbox record");
      const message = readFileSync(join(inbox, record), "utf8").trimEnd().split("\n").at(-1) ?? "";
      const noteId = fields(await view(), "/notes/sends#notes").get("draft");
      expect(noteId).toBeTruthy();
      expect(JSON.parse(message)).toMatchObject({ noteId, questionId: "question", version: 2 });
      rmSync(lock, { recursive: true });
      const reply = Bun.spawnSync([process.execPath, cli, "notes", "answer", reports,
        "--note", noteId ?? "", "--text", "Received revision 2 before confirmation."]);
      expect(reply.exitCode).toBe(0);
      const saved = JSON.parse(readFileSync(join(reports, ".manus-notes/notes.json"), "utf8"));
      expect(saved).toMatchObject({ notes: { [noteId ?? ""]: { firstmate: { state: "delivered" } } } });
      const page = await view();
      expect(page).toContain("1 of 1 answered");
      expect(page).toContain("Completed");
      expect(page).not.toContain("Retry delivery");
    }, { ...process.env, FM_HOME: home, MANUS_FIRSTMATE_INBOX_LIB: library });
  } finally {
    rmSync(reports, { recursive: true, force: true });
  }
}, 20000);

test("retries one inbox choice without duplicating it and never uses a revision 2 reply to complete revision 3", async () => {
  const root = mkdtempSync(join(tmpdir(), "manus-firstmate-"));
  const home = join(root, "home");
  const reports = join(root, "reports");
  const library = join(root, "inbox.sh");
  const inbox = join(home, "state/example-task.inbox");
  const prior = "/reports/csv-retry/2";
  const current = "/reports/csv-retry/3";
  try {
    mkdirSync(join(home, "state"), { recursive: true });
    mkdirSync(reports);
    writeFileSync(join(home, "state/example-task.meta"), "window=scratch:endpoint\n");
    writeFileSync(library, fakeInbox);
    writeFileSync(join(reports, "v2.json"), JSON.stringify({ ...choice, version: 2, taskId: "example-task" }));
    await withBoard(reports, async (base) => {
      const post = (path: string, body: URLSearchParams) => fetch(new URL(path, base), {
        method: "POST", redirect: "manual", headers: { Origin: base.origin }, body,
      });
      const view = async () => (await fetch(new URL(prior, base))).text();
      expect((await post("/notes/drafts", new URLSearchParams({
        report: "csv-retry", version: "2", kind: "decision", target: "question",
        selected: "manual", text: "Keep this release unchanged.",
      }))).status).toBe(303);
      const send = fields(await view(), "/notes/sends#notes");
      writeFileSync(join(home, "lose-confirmation"), "");
      const failed = await post("/notes/sends", send);
      expect(failed.status).toBe(500);
      expect(await failed.text()).toContain("Retry delivery");
      expect((await post("/notes/sends", send)).status).toBe(303);
      expect((await post("/notes/sends", send)).status).toBe(303);
      const messages = readdirSync(inbox).filter((name) => name.endsWith(".msg"));
      expect(messages).toHaveLength(1);
      const [message] = messages;
      if (!message) throw new Error("Missing inbox record");
      const record = readFileSync(join(inbox, message), "utf8");
      expect(record).toContain("schema=fm-task-inbox.v1\n");
      expect(JSON.parse(record.trimEnd().split("\n").at(-1) ?? "")).toEqual({
        schema: "manus-choice.v1", taskId: "example-task", reportId: "csv-retry", version: 2,
        questionId: "question", selectedOptionId: "manual", noteId: send.get("draft"),
        reportsDirectory: reports, text: "Keep this release unchanged.",
      });
      expect(readFileSync(join(home, "rings"), "utf8")).toBe("scratch:endpoint\n");
      const reply = Bun.spawnSync([process.execPath, cli, "notes", "answer", reports,
        "--note", send.get("draft") ?? "", "--text", "Received revision 2."]);
      expect(reply.exitCode).toBe(0);
      expect(await view()).toContain("1 of 1 answered");
    }, { ...process.env, FM_HOME: home, MANUS_FIRSTMATE_INBOX_LIB: library });

    writeFileSync(join(reports, "v3.json"), JSON.stringify({ ...choice, version: 3, taskId: "example-task" }));
    await withBoard(reports, async (base) => {
      const view = async (path: string) => (await fetch(new URL(path, base))).text();
      const before = await view(current);
      expect(before).toContain("0 of 1 answered");
      const body = fields(before, "/notes/recommendations#questions");
      const send = () => fetch(new URL("/notes/recommendations", base), {
        method: "POST", redirect: "manual", headers: { Origin: base.origin }, body,
      });
      expect((await send()).status).toBe(303);
      expect((await send()).status).toBe(303);
      expect(await view(current)).toContain("0 of 1 answered");
      expect(await view(prior)).toContain("1 of 1 answered");
      const records = readdirSync(inbox).filter((name) => name.endsWith(".msg"))
        .map((name) => readFileSync(join(inbox, name), "utf8"));
      expect(records).toHaveLength(2);
      expect(records.find((record) => record.includes('"version":3'))).toContain('"selectedOptionId":"retry"');
    }, { ...process.env, FM_HOME: home, MANUS_FIRSTMATE_INBOX_LIB: library });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 20000);

import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { Console, Effect } from "effect";
import { loadNotes, NotesError, pendingNotes, postNoteAnswer, updateNotes } from "./notes.ts";
import { loadBoard } from "./serve.ts";

export const notesUsage = "Usage: manus notes pending [dir] | manus notes answer [dir] --note <id> --text <text> [--select <optionId>]";

function answerArgs(args: readonly string[]) {
  let directory = "examples";
  let note: string | undefined;
  let text = "";
  let selected: string | undefined;
  const rest = [...args];
  if (rest.length && !rest[0]?.startsWith("-")) directory = rest.shift() ?? directory;
  while (rest.length) {
    const flag = rest.shift();
    const value = rest.shift();
    if (value === undefined) return undefined;
    if (flag === "--note") note = value;
    else if (flag === "--text") text = value;
    else if (flag === "--select") selected = value;
    else return undefined;
  }
  if (!note) return undefined;
  return { directory, note, text, selected };
}

export const runNotes = Effect.fnUntraced(function*(args: readonly string[]) {
  const [subcommand, ...rest] = args;
  if (subcommand === "pending") {
    const [directory = "examples", extra] = rest;
    if (!directory || directory.startsWith("-") || extra !== undefined) {
      yield* Console.error(notesUsage);
      return 2;
    }
    const program = Effect.gen(function*() {
      const store = yield* loadNotes(directory);
      yield* Console.log(JSON.stringify(pendingNotes(store).map((note) => ({
        noteId: note.noteId,
        reportId: note.reportId,
        version: note.version,
        target: note.target,
        text: note.text,
        ...(note.questionId === undefined ? {} : { questionId: note.questionId }),
        ...(note.options === undefined ? {} : { options: note.options }),
        ...(note.selectedOptionId === undefined ? {} : { selectedOptionId: note.selectedOptionId }),
        sentAt: note.sentAt,
      })), null, 2));
      return 0;
    });
    return yield* program.pipe(
      Effect.provide([BunFileSystem.layer, BunPath.layer]),
      Effect.catch((error) => Console.error("Cannot list notes: " + error.message).pipe(Effect.as(1))),
    );
  }
  if (subcommand === "answer") {
    const parsed = answerArgs(rest);
    if (!parsed) {
      yield* Console.error(notesUsage);
      return 2;
    }
    const program = Effect.gen(function*() {
      const { board } = yield* loadBoard(parsed.directory);
      const answeredAt = new Date().toISOString();
      const store = yield* updateNotes(parsed.directory, (current) => {
        const found = current.notes[parsed.note];
        if (!found || found.state !== "sent") {
          return { error: "No sent note " + JSON.stringify(parsed.note) + " in " + parsed.directory + "." };
        }
        const entry = board.get("/reports/" + found.reportId + "/" + found.version);
        if (!entry) {
          return { error: "Note " + found.noteId + " refers to missing report revision /reports/" +
            found.reportId + "/" + found.version + "." };
        }
        return postNoteAnswer(current, entry.report, parsed.note, {
          text: parsed.text,
          ...(parsed.selected === undefined ? {} : { selectedOptionId: parsed.selected }),
          answeredAt,
        });
      });
      const answered = store.notes[parsed.note];
      if (!answered || answered.state !== "sent") return yield* new NotesError({ status: 500, message: "The answered note is missing." });
      yield* Console.log(JSON.stringify({ noteId: parsed.note, acceptedAt: answered.sentAt, answeredAt }));
      return 0;
    });
    return yield* program.pipe(
      Effect.provide([BunFileSystem.layer, BunPath.layer]),
      Effect.catch((error) => Console.error("Cannot post the answer: " + error.message).pipe(Effect.as(1))),
    );
  }
  yield* Console.error(notesUsage);
  return 2;
});

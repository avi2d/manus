import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { Console, Effect, Option, Result, Schema } from "effect";
import { loadNotes, NotesError, pendingNotes, postNoteAnswer, updateNotes, type SentNote } from "./notes.ts";
import { loadBoard } from "./serve.ts";

export const notesUsage = "Usage: manus notes pending [dir] | manus notes wait [dir] [--report <reportId>] [--timeout <seconds>] | manus notes answer [dir] --note <id> --text <text> [--select <optionId>]";

const timeoutSeconds = Schema.decodeUnknownResult(
  Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 3600 })),
);

function waitArgs(args: readonly string[]) {
  const rest = [...args];
  const directory = rest[0] && !rest[0].startsWith("-") ? rest.shift() ?? "examples" : "examples";
  let reportId: string | undefined;
  let timeout: number | undefined;
  while (rest.length) {
    const flag = rest.shift();
    const value = rest.shift();
    if (!value || value.startsWith("-")) return undefined;
    if (flag === "--report" && reportId === undefined) reportId = value;
    else if (flag === "--timeout" && timeout === undefined) {
      const parsed = timeoutSeconds(value);
      if (Result.isFailure(parsed)) return undefined;
      timeout = parsed.success;
    } else return undefined;
  }
  return { directory, reportId, timeout: timeout ?? 30 };
}

const listPending = (directory: string, reportId?: string) => loadNotes(directory).pipe(
  Effect.map((store) => pendingNotes(store).filter((note) => reportId === undefined || note.reportId === reportId)),
);

const waitForPending = Effect.fnUntraced(function*(options: NonNullable<ReturnType<typeof waitArgs>>) {
  while (true) {
    const notes = yield* listPending(options.directory, options.reportId);
    if (notes.length) return notes;
    yield* Effect.sleep("200 millis");
  }
});

function printPending(notes: readonly SentNote[]) {
  return Console.log(JSON.stringify(notes.map((note) => ({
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
}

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
    return yield* listPending(directory).pipe(
      Effect.flatMap(printPending),
      Effect.as(0),
      Effect.provide([BunFileSystem.layer, BunPath.layer]),
      Effect.catch((error) => Console.error("Cannot list notes: " + error.message).pipe(Effect.as(1))),
    );
  }
  if (subcommand === "wait") {
    const options = waitArgs(rest);
    if (!options) {
      yield* Console.error(notesUsage);
      return 2;
    }
    return yield* waitForPending(options).pipe(
      Effect.timeoutOption(`${options.timeout} seconds`),
      Effect.flatMap((notes) => printPending(Option.getOrElse(notes, () => []))),
      Effect.as(0),
      Effect.provide([BunFileSystem.layer, BunPath.layer]),
      Effect.catch((error) => Console.error("Cannot wait for notes: " + error.message).pipe(Effect.as(1))),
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

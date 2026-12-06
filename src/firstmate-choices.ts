import { fileURLToPath } from "node:url";
import { Effect, Path, Result, Schedule } from "effect";
import { isSentChoice, NotesError, updateNotes, type SentChoice, type SentNote } from "./notes.ts";

const inboxScript = fileURLToPath(new URL("./firstmate-inbox.sh", import.meta.url));

type PendingChoice = SentChoice & { readonly firstmate: { readonly taskId: string; readonly state: "pending" } };

function isPendingChoice(note: SentNote): note is PendingChoice {
  return isSentChoice(note) && note.firstmate?.state === "pending";
}

function inboxMessage(choice: PendingChoice, reportsDirectory: string): string {
  const { reportId, version, noteId, selectedOptionId, text } = choice;
  return "Manus choice from the local reviewer. Reply with manus notes answer using the reports directory and note ID below.\n" +
    JSON.stringify({
      schema: "manus-choice.v1",
      taskId: choice.firstmate.taskId,
      reportId,
      version,
      questionId: choice.target.questionId,
      selectedOptionId,
      noteId,
      reportsDirectory,
      text,
    });
}

const deliverChoice = Effect.fnUntraced(function* (directory: string, choice: PendingChoice) {
  const path = yield* Path.Path;
  const { FM_HOME, MANUS_FIRSTMATE_INBOX_LIB, HOME, PATH, TMPDIR } = process.env;
  if (!FM_HOME || !path.isAbsolute(FM_HOME) || !MANUS_FIRSTMATE_INBOX_LIB || !path.isAbsolute(MANUS_FIRSTMATE_INBOX_LIB)) {
    return yield* new NotesError({
      status: 500,
      message: "The choice was saved. Start the board with absolute FM_HOME and MANUS_FIRSTMATE_INBOX_LIB paths, then retry delivery in Review notes.",
    });
  }
  const failure = new NotesError({
    status: 500,
    message: "Could not confirm delivery to Firstmate. Check that the task has a local endpoint in the configured home, then retry delivery in Review notes.",
  });
  const exitCode = yield* Effect.tryPromise({
    try: () => Bun.spawn(["/bin/bash", inboxScript, MANUS_FIRSTMATE_INBOX_LIB, choice.firstmate.taskId], {
      env: { FM_HOME, HOME, PATH, TMPDIR },
      stdin: new Blob([inboxMessage(choice, path.resolve(directory))]),
      stdout: "ignore",
      stderr: "ignore",
      timeout: 10000,
    }).exited,
    catch: () => failure,
  });
  if (exitCode !== 0) return yield* failure;

  yield* updateNotes(directory, (store) => {
    const note = store.notes[choice.noteId];
    if (note?.state !== "sent" || !isPendingChoice(note)) return { store };
    return { store: { notes: { ...store.notes, [note.noteId]: {
      ...note, firstmate: { ...note.firstmate, state: "delivered" },
    } } } };
  }).pipe(Effect.retry({
    while: (error) => error.reason === "write-lock-held",
    schedule: Schedule.spaced("50 millis"),
    times: 3,
  }));
});

export const deliverFirstmateChoices = Effect.fnUntraced(function* (directory: string, notes: readonly SentNote[]) {
  const results = yield* Effect.forEach(notes.filter(isPendingChoice), (note) => Effect.result(deliverChoice(directory, note)));
  const failure = results.find(Result.isFailure);
  if (failure) return yield* failure.failure;
});

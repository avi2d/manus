import { Effect, FileSystem, Path, Predicate, Schema } from "effect";
import type { Report } from "./board.ts";
import { checkNoteTarget, NoteOption, NoteTarget, reportQuestionOptions } from "./note-targets.ts";
import { TaskId } from "./schema.ts";

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

const NoteCore = {
  reportId: Schema.String,
  version: PositiveInt,
  target: NoteTarget,
  text: Schema.String,
  questionId: Schema.optionalKey(Schema.String),
  options: Schema.optionalKey(Schema.Array(NoteOption)),
  selectedOptionId: Schema.optionalKey(Schema.String),
};
const NoteDraft = Schema.Struct({
  ...NoteCore,
  state: Schema.Literal("draft"),
  draftId: Schema.String,
  idempotencyKey: Schema.String,
  createdAt: Schema.String,
});
export type NoteDraft = typeof NoteDraft.Type;
const NoteAnswer = Schema.Struct({
  text: Schema.String,
  selectedOptionId: Schema.optionalKey(Schema.String),
  answeredAt: Schema.String,
});
type NoteAnswer = typeof NoteAnswer.Type;
const SentNote = Schema.Struct({
  ...NoteCore,
  state: Schema.Literal("sent"),
  noteId: Schema.String,
  idempotencyKey: Schema.String,
  sentAt: Schema.String,
  firstmate: Schema.optionalKey(Schema.Struct({
    taskId: TaskId,
    state: Schema.Literals(["pending", "delivered"]),
  })),
  answer: Schema.optionalKey(NoteAnswer),
});
export type SentNote = typeof SentNote.Type;
const StoredNote = Schema.Union([NoteDraft, SentNote]);
const NotesFile = Schema.Struct({
  notes: Schema.Record(Schema.String, StoredNote),
});
export type NotesFile = typeof NotesFile.Type;
export type NotesForRevision = {
  readonly drafts: readonly NoteDraft[];
  readonly sent: readonly SentNote[];
};

export class NotesError extends Schema.TaggedError<NotesError>()("NotesError", {
  status: Schema.Literals([400, 500]),
  message: Schema.String,
  reason: Schema.optionalKey(Schema.Literal("write-lock-held")),
}) {}

const notesDirectoryName = ".manus-notes";
const notesFileName = "notes.json";

export function emptyNotes(): NotesFile {
  return { notes: {} };
}

export function makeNoteId(prefix: string): string {
  return prefix + "-" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
}

export function notesFor(store: NotesFile, reportId: string, version: number): NotesForRevision {
  const drafts: NoteDraft[] = [];
  const sent: SentNote[] = [];
  for (const note of Object.values(store.notes)) {
    if (note.reportId !== reportId || note.version !== version) continue;
    if (note.state === "draft") drafts.push(note);
    else sent.push(note);
  }
  drafts.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  sent.sort((left, right) => left.sentAt.localeCompare(right.sentAt));
  return { drafts, sent };
}

type DecisionTarget = Extract<NoteTarget, { kind: "decision" }>;
export type SentChoice = SentNote & { readonly target: DecisionTarget; readonly selectedOptionId: string };

export function isSentChoice(note: SentNote): note is SentChoice {
  return note.target.kind === "decision" && note.selectedOptionId !== undefined;
}

export function sentDecisionChoice(notes: readonly SentNote[], questionId: string): SentChoice | undefined {
  return notes.findLast((note): note is SentChoice => isSentChoice(note) && note.target.questionId === questionId);
}

export function isChoiceLocked(
  sent: readonly SentNote[],
  target: NoteTarget,
  selectedOptionId: string | undefined,
): boolean {
  if (target.kind !== "decision" || selectedOptionId === undefined) return false;
  return sentDecisionChoice(sent, target.questionId) !== undefined;
}

function checkChoiceLock(
  store: NotesFile,
  note: Pick<NewDraft, "reportId" | "version" | "target" | "selectedOptionId">,
): string | undefined {
  const sent = notesFor(store, note.reportId, note.version).sent;
  if (!isChoiceLocked(sent, note.target, note.selectedOptionId)) return undefined;
  return "A choice is already sent for this question. To change your mind, send a text note without a selection.";
}

function awaitsFirstmateDelivery(note: SentNote): boolean {
  return note.firstmate?.state === "pending";
}

export function pendingNotes(store: NotesFile): readonly SentNote[] {
  return Object.values(store.notes)
    .filter((note): note is SentNote => note.state === "sent" && note.answer === undefined && !awaitsFirstmateDelivery(note))
    .sort((left, right) => left.sentAt.localeCompare(right.sentAt));
}

function snapshotDecisionNote(
  report: Report,
  target: NoteTarget,
): { questionId: string; options: NoteOption[] } | { error: string } {
  if (target.kind !== "decision") return { questionId: "", options: [] };
  const options = reportQuestionOptions(report, target.questionId);
  if (!options) return { error: "The decision target names no question on this revision." };
  return { questionId: target.questionId, options };
}

export function checkDecisionOptions(
  report: Report,
  questionId: string,
  stored: readonly NoteOption[],
): string | undefined {
  const current = reportQuestionOptions(report, questionId);
  if (!current) return "The revision asks no question " + JSON.stringify(questionId);
  const same = stored.length === current.length && stored.every((option, index) =>
    option.optionId === current.at(index)?.optionId && option.label === current.at(index)?.label &&
    option.result === current.at(index)?.result);
  if (!same) return "The stored options do not match " + report.reportId + " version " + report.version;
  return undefined;
}

export type NewDraft = {
  readonly draftId: string;
  readonly idempotencyKey: string;
  readonly reportId: string;
  readonly version: number;
  readonly target: NoteTarget;
  readonly text: string;
  readonly selectedOptionId?: string | undefined;
  readonly createdAt: string;
};

export function createDraft(
  store: NotesFile,
  report: Report,
  input: NewDraft,
  hasRecordedDecisions = false,
): { store: NotesFile } | { error: string } {
  if (input.reportId !== report.reportId || input.version !== report.version) {
    return { error: "The note names another revision. Reload the revision shown." };
  }
  const anchored = checkNoteTarget(report, input.target, hasRecordedDecisions);
  if (anchored !== undefined) return { error: anchored };
  const text = input.text.trim();
  if (input.selectedOptionId !== undefined && input.target.kind !== "decision") {
    return { error: "Only a decision note takes a proposed selection." };
  }
  const snapshot = snapshotDecisionNote(report, input.target);
  if ("error" in snapshot) return snapshot;
  if (input.selectedOptionId !== undefined &&
    !snapshot.options.some((option) => option.optionId === input.selectedOptionId)) {
    return { error: "The proposed selection names no option on this revision." };
  }
  if (!text && input.selectedOptionId === undefined) return { error: "Write the note before saving it." };
  const locked = checkChoiceLock(store, input);
  if (locked !== undefined) return { error: locked };
  const draft: NoteDraft = {
    state: "draft",
    draftId: input.draftId,
    idempotencyKey: input.idempotencyKey,
    reportId: input.reportId,
    version: input.version,
    target: input.target,
    text,
    ...(snapshot.questionId ? { questionId: snapshot.questionId } : {}),
    ...(snapshot.options.length ? { options: snapshot.options } : {}),
    ...(input.selectedOptionId === undefined ? {} : { selectedOptionId: input.selectedOptionId }),
    createdAt: input.createdAt,
  };
  return { store: { notes: { ...store.notes, [draft.draftId]: draft } } };
}

function checkSendable(report: Report, hasRecordedDecisions: boolean, draft: NoteDraft): string | undefined {
  if (draft.target.kind === "decision") {
    const mismatch = checkDecisionOptions(report, draft.questionId ?? "", draft.options ?? []);
    return mismatch === undefined ? undefined : mismatch + ". The draft is kept below.";
  }
  const moved = checkNoteTarget(report, draft.target, hasRecordedDecisions);
  return moved === undefined ? undefined : moved + " The draft is kept below.";
}

export function deliverDraft(
  store: NotesFile,
  report: Report,
  draftId: string,
  idempotencyKey: string,
  sentAt: string,
  hasRecordedDecisions: boolean,
): { store: NotesFile } | { error: string } {
  const draft = store.notes[draftId];
  if (!draft) return { error: "The draft is gone. Save the note again." };
  if (draft.idempotencyKey !== idempotencyKey) {
    return { error: "The send key does not match the draft. Reload the revision." };
  }
  if (draft.reportId !== report.reportId || draft.version !== report.version) {
    return { error: "The note names another revision. Reload the revision shown." };
  }
  if (draft.state === "sent") return { store };
  const locked = checkChoiceLock(store, draft);
  if (locked !== undefined) return { error: locked };
  const sendable = checkSendable(report, hasRecordedDecisions, draft);
  if (sendable !== undefined) return { error: sendable };
  const sent: SentNote = {
    state: "sent",
    reportId: draft.reportId,
    version: draft.version,
    target: draft.target,
    text: draft.text,
    ...(draft.questionId === undefined ? {} : { questionId: draft.questionId }),
    ...(draft.options === undefined ? {} : { options: draft.options }),
    ...(draft.selectedOptionId === undefined ? {} : { selectedOptionId: draft.selectedOptionId }),
    noteId: draft.draftId,
    idempotencyKey: draft.idempotencyKey,
    sentAt,
    ...(draft.target.kind === "decision" && draft.selectedOptionId !== undefined && report.taskId !== undefined
      ? { firstmate: { taskId: report.taskId, state: "pending" } } : {}),
  };
  return { store: { notes: { ...store.notes, [draftId]: sent } } };
}

export function discardDraft(store: NotesFile, draftId: string): { store: NotesFile } | { error: string } {
  const draft = store.notes[draftId];
  if (!draft || draft.state !== "draft") return { error: "The draft is gone." };
  const notes = { ...store.notes };
  delete notes[draftId];
  return { store: { notes } };
}

export type NoteAnswerInput = {
  readonly text: string;
  readonly selectedOptionId?: string | undefined;
  readonly answeredAt: string;
};

function withAnswer(store: NotesFile, noteId: string, found: SentNote, answer: NoteAnswer): NotesFile {
  const { firstmate } = found;
  const answered: SentNote = firstmate
    ? { ...found, answer, firstmate: { ...firstmate, state: "delivered" } }
    : { ...found, answer };
  return { notes: { ...store.notes, [noteId]: answered } };
}

function checkDecisionAnswer(
  report: Report,
  found: SentNote,
  incoming: NoteAnswerInput,
): { error: string } | { selected: string | undefined } {
  if (report.reportId !== found.reportId || report.version !== found.version) {
    return { error: "The note belongs to " + found.reportId + " version " + found.version + ", not this revision." };
  }
  const mismatch = checkDecisionOptions(report, found.questionId ?? "question", found.options ?? []);
  if (mismatch !== undefined) return { error: mismatch + ". Send a new note from the revision shown." };
  const selected = incoming.selectedOptionId;
  if (selected !== undefined && !(found.options ?? []).some((option) => option.optionId === selected)) {
    return { error: "The stored options name no " + JSON.stringify(selected) + ". Answer without a selection." };
  }
  return { selected };
}

export function postNoteAnswer(
  store: NotesFile,
  report: Report,
  noteId: string,
  incoming: NoteAnswerInput,
): { store: NotesFile } | { error: string } {
  const text = incoming.text.trim();
  if (!text) return { error: "Write the answer before posting it." };
  const found = store.notes[noteId];
  if (!found || found.state !== "sent") return { error: "No sent note " + JSON.stringify(noteId) + " on this board." };
  if (found.answer !== undefined) return { error: "The note already has an answer. Fetch it again to read it." };
  if (found.target.kind === "decision") {
    const checked = checkDecisionAnswer(report, found, incoming);
    if ("error" in checked) return checked;
    return {
      store: withAnswer(store, noteId, found, {
        text,
        answeredAt: incoming.answeredAt,
        ...(checked.selected === undefined ? {} : { selectedOptionId: checked.selected }),
      }),
    };
  }
  if (incoming.selectedOptionId !== undefined) {
    return { error: "This note asks for text, not a selection. Post the answer without one." };
  }
  return { store: withAnswer(store, noteId, found, { text, answeredAt: incoming.answeredAt }) };
}

const decodeNotes = Schema.decodeUnknownEffect(NotesFile, { errors: "all", onExcessProperty: "error" });

export const loadNotes = Effect.fnUntraced(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(directory, notesDirectoryName, notesFileName);
  if (!(yield* fs.exists(file))) return emptyNotes();
  const source = yield* fs.readFileString(file).pipe(
    Effect.mapError((cause) => new NotesError({ status: 500, message: "Cannot read the notes file: " + String(cause) })),
  );
  const parsed: unknown = yield* Effect.try({
    try: () => JSON.parse(source),
    catch: () => new NotesError({ status: 500, message: "The notes file is not JSON. Fix or remove it and retry." }),
  });
  return yield* decodeNotes(parsed).pipe(
    Effect.mapError((cause) => new NotesError({ status: 500, message: "The notes file is not notes: " + cause.message })),
  );
});

export const transactNotes = Effect.fnUntraced(function* <Updated extends { store: NotesFile }>(
  directory: string,
  update: (store: NotesFile) => Updated | { error: string },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = path.join(directory, notesDirectoryName);
  const lock = path.join(folder, "write.lock");
  yield* fs.makeDirectory(folder, { recursive: true }).pipe(
    Effect.mapError((cause) => new NotesError({ status: 500, message: "Cannot write the notes file: " + String(cause) })),
  );
  return yield* Effect.acquireUseRelease(
    fs.makeDirectory(lock).pipe(
      Effect.mapError((cause) => new NotesError({
        status: 500,
        message: "Cannot lock the notes. Retry after the other writer finishes. " + String(cause),
        ...(Predicate.isTagged(cause.reason, "AlreadyExists") ? { reason: "write-lock-held" } : {}),
      })),
    ),
    () => Effect.gen(function* () {
      const current = yield* loadNotes(directory);
      const updated = update(current);
      if ("error" in updated) return yield* new NotesError({ status: 400, message: updated.error });
      if (updated.store === current) return updated;
      yield* Effect.scoped(Effect.gen(function* () {
        const temporary = yield* fs.makeTempFileScoped({ directory: folder, prefix: "notes-" });
        yield* fs.writeFileString(temporary, JSON.stringify(updated.store));
        yield* fs.rename(temporary, path.join(folder, notesFileName));
      })).pipe(
        Effect.mapError((cause) => new NotesError({ status: 500, message: "Cannot write the notes file: " + String(cause) })),
      );
      return updated;
    }),
    () => fs.remove(lock, { recursive: true }).pipe(
      Effect.mapError((cause) => new NotesError({ status: 500, message: "Cannot unlock the notes: " + String(cause) })),
    ),
  );
});

export const updateNotes = Effect.fnUntraced(function* (
  directory: string,
  update: (store: NotesFile) => { store: NotesFile } | { error: string },
) {
  const { store } = yield* transactNotes(directory, update);
  return store;
});

import type { ReactElement } from "react";
import type { Report } from "./board.ts";
import { Markdown } from "./markdown-view.tsx";
import { noteKinds, targetLabel } from "./note-targets.ts";
import { isChoiceLocked, type NoteDraft, type NotesForRevision, type SentNote } from "./notes.ts";
import { RecordCard, Section } from "./page-ui.tsx";

function SelectedOption({ note }: { readonly note: NoteDraft | SentNote }) {
  if (!note.selectedOptionId) return null;
  const label = note.options?.find((option) => option.optionId === note.selectedOptionId)?.label ?? note.selectedOptionId;
  return <p className="text-sm text-muted-foreground">Proposed selection: <Markdown text={label} inline /></p>;
}

function NoteHeading({ note, report }: { readonly note: NoteDraft | SentNote; readonly report: Report }) {
  const { target } = note;
  const question = report.type === "brief" && target.kind === "decision"
    ? report.questions.find(({ questionId }) => questionId === target.questionId)?.question
    : undefined;
  return <h3 className="font-semibold">
    {note.state === "draft" ? "Draft for " : null}
    {question ? <Markdown text={question} inline /> : targetLabel(target, report.type)}
  </h3>;
}

function SentCard({ note, report, live }: { readonly note: SentNote; readonly report: Report; readonly live: boolean }) {
  return <RecordCard id={"note-" + note.noteId}>
    <div className="space-y-1">
      <NoteHeading note={note} report={report} />
      {note.text ? <Markdown text={note.text} /> : null}
      <SelectedOption note={note} />
    </div>
    <dl className="space-y-1 text-sm">
      <div><dt className="font-medium text-muted-foreground">Receipt</dt><dd>Sent <time dateTime={note.sentAt}>{note.sentAt}</time>.</dd></div>
      <div><dt className="font-medium text-muted-foreground">Agent answer</dt>
        {note.answer ? <dd><time dateTime={note.answer.answeredAt}>{note.answer.answeredAt}</time>
          {note.answer.selectedOptionId ? " · Selected " + note.answer.selectedOptionId : ""}
          {note.answer.text ? <Markdown text={note.answer.text} /> : null}</dd>
          : <dd className="text-muted-foreground">Waiting for the agent answer.{live ? " Reload this page to check for a reply." : null}</dd>}</div>
    </dl>
  </RecordCard>;
}

type DraftBlock = "choice-sent" | "revision-closed";

const draftBlockMessages = {
  "choice-sent": "A choice is already sent for this question. You can discard this draft.",
  "revision-closed": "This revision is no longer open for choices. You can discard this draft.",
} satisfies Record<DraftBlock, string>;

function draftBlock(note: NoteDraft, sent: readonly SentNote[], canSelect: boolean): DraftBlock | undefined {
  if (isChoiceLocked(sent, note.target, note.selectedOptionId)) return "choice-sent";
  if (note.selectedOptionId !== undefined && !canSelect) return "revision-closed";
  return undefined;
}

function DraftCard({ note, report, blocked }: {
  readonly note: NoteDraft; readonly report: Report; readonly blocked: DraftBlock | undefined;
}) {
  const { reportId, version } = report;
  return <RecordCard id={"draft-" + note.draftId}>
    <div className="space-y-1">
      <NoteHeading note={note} report={report} />
      {note.text ? <Markdown text={note.text} /> : null}
      <SelectedOption note={note} />
    </div>
    <div className="flex flex-wrap gap-2">
      {!blocked ? <form method="post" action="/notes/sends#notes">
        <input type="hidden" name="report" value={reportId} />
        <input type="hidden" name="version" value={version} />
        <input type="hidden" name="draft" value={note.draftId} />
        <input type="hidden" name="key" value={note.idempotencyKey} />
        <button type="submit" className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">Send</button>
      </form> : null}
      <form method="post" action="/notes/discards">
        <input type="hidden" name="report" value={reportId} />
        <input type="hidden" name="version" value={version} />
        <input type="hidden" name="draft" value={note.draftId} />
        <button type="submit" className="rounded-md border px-3 py-1.5 text-sm">Discard</button>
      </form>
    </div>
    <p className="text-sm text-muted-foreground">{blocked
      ? draftBlockMessages[blocked] : "The agent can read this only after you press Send."}</p>
  </RecordCard>;
}

export type DraftFormValues = {
  readonly fromQuestion: boolean;
  readonly kind: string;
  readonly target: string;
  readonly text: string;
  readonly selected: string;
};

function NewDraftForm({ reportId, version, canSelect, values }: {
  readonly reportId: string; readonly version: number; readonly canSelect: boolean; readonly values?: DraftFormValues | undefined;
}) {
  return <RecordCard>
    <h3 className="font-semibold">New note</h3>
    <form method="post" action="/notes/drafts" className="space-y-3">
      <input type="hidden" name="report" value={reportId} />
      <input type="hidden" name="version" value={version} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">Target kind
          <select name="kind" defaultValue={values?.kind} className="mt-1 block w-full rounded-md border px-2 py-1.5 text-base">
            {noteKinds.map((kind) => <option key={kind} value={kind}>{kind}</option>)}
          </select>
        </label>
        <label className="block text-sm">Target
          <input name="target" defaultValue={values?.target} placeholder="evidence, options:1, timer-flow, question" className="mt-1 block w-full rounded-md border px-2 py-1.5 text-base" />
        </label>
      </div>
      <p className="text-sm text-muted-foreground">Name a section ID, a table target as table:row, a diagram ID, or a question ID.</p>
      <label className="block text-sm">Note
        <textarea name="text" defaultValue={values?.text} rows={3} className="mt-1 block w-full rounded-md border px-2 py-1.5 text-base" />
      </label>
      {canSelect ? <label className="block text-sm">Proposed selection, for a decision target only
        <input name="selected" defaultValue={values?.selected} placeholder="retry" className="mt-1 block w-full rounded-md border px-2 py-1.5 text-base" />
      </label> : null}
      <button type="submit" className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">Save draft</button>
    </form>
  </RecordCard>;
}

export function NotesSection({ report, notes, controls, canSelect, message, draftForm }: {
  readonly report: Report; readonly notes: NotesForRevision; readonly canSelect: boolean;
  readonly controls: boolean; readonly message?: string | undefined;
  readonly draftForm?: DraftFormValues | undefined;
}): ReactElement {
  return <Section id="notes" title="Review notes">
    {message ? <p role="status" className="text-sm font-medium">{message}</p> : null}
    {notes.sent.length ? notes.sent.map((note) => <SentCard key={note.noteId} note={note} report={report} live={controls} />)
      : <p className="text-sm text-muted-foreground">No sent notes on this revision.</p>}
    {controls ? <>
      {notes.drafts.map((note) => <DraftCard key={note.draftId} note={note} report={report}
        blocked={draftBlock(note, notes.sent, canSelect)} />)}
      <NewDraftForm reportId={report.reportId} version={report.version} canSelect={canSelect} values={draftForm} />
    </> : null}
  </Section>;
}

import { useId, type ReactElement } from "react";
import { Button } from "./components/ui/button.tsx";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "./components/ui/field.tsx";
import { Input } from "./components/ui/input.tsx";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import type { Report } from "./board.ts";
import { Markdown } from "./markdown-view.tsx";
import { noteKinds, targetLabel } from "./note-targets.ts";
import { isChoiceLocked, type NoteDraft, type NotesForRevision, type SentNote } from "./notes.ts";
import { FormError, RecordCard, Section } from "./page-ui.tsx";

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

function SendForm({ report, noteId, sendKey, retry }: {
  readonly report: Report; readonly noteId: string; readonly sendKey: string; readonly retry: boolean;
}) {
  return <form method="post" action="/notes/sends#notes">
    <input type="hidden" name="report" value={report.reportId} />
    <input type="hidden" name="version" value={report.version} />
    <input type="hidden" name="draft" value={noteId} />
    <input type="hidden" name="key" value={sendKey} />
    <Button type="submit">{retry ? "Retry delivery" : "Send"}</Button>
  </form>;
}

function NotePreview({ note, report }: { readonly note: NoteDraft | SentNote; readonly report: Report }) {
  return <div className="space-y-1">
    <NoteHeading note={note} report={report} />
    {note.text ? <Markdown text={note.text} /> : null}
    <SelectedOption note={note} />
  </div>;
}

function SentCard({ note, report, live }: { readonly note: SentNote; readonly report: Report; readonly live: boolean }) {
  const pending = note.firstmate?.state === "pending";
  return <RecordCard id={"note-" + note.noteId}>
    <NotePreview note={note} report={report} />
    <dl className="space-y-1 text-sm">
      <div><dt className="font-medium text-muted-foreground">Receipt</dt>
        {pending ? <dd>Choice saved. Delivery to Firstmate is not confirmed.</dd>
          : <dd>Sent <time dateTime={note.sentAt}>{note.sentAt}</time>.</dd>}
      </div>
      <div><dt className="font-medium text-muted-foreground">Agent answer</dt>
        {note.answer ? <dd><time dateTime={note.answer.answeredAt}>{note.answer.answeredAt}</time>
          {note.answer.selectedOptionId ? " · Selected " + note.answer.selectedOptionId : ""}
          {note.answer.text ? <Markdown text={note.answer.text} /> : null}</dd>
          : <dd className="text-muted-foreground">{pending ? "No reply yet."
            : <>Waiting for the agent answer.{live ? " Reload this page to check for a reply." : null}</>}</dd>}</div>
    </dl>
    {live && pending ? <SendForm report={report} noteId={note.noteId} sendKey={note.idempotencyKey} retry /> : null}
  </RecordCard>;
}

function DraftCard({ note, report, locked }: { readonly note: NoteDraft; readonly report: Report; readonly locked: boolean }) {
  const { reportId, version } = report;
  return <RecordCard id={"draft-" + note.draftId}>
    <NotePreview note={note} report={report} />
    <div className="flex flex-wrap gap-2">
      {!locked ? <SendForm report={report} noteId={note.draftId} sendKey={note.idempotencyKey} retry={false} /> : null}
      <form method="post" action="/notes/discards#notes">
        <input type="hidden" name="report" value={reportId} />
        <input type="hidden" name="version" value={version} />
        <input type="hidden" name="draft" value={note.draftId} />
        <Button type="submit" variant="outline">Discard</Button>
      </form>
    </div>
    <p className="text-sm text-muted-foreground">{locked
      ? "A choice is already sent for this question. You can discard this draft."
      : "The agent can read this only after you press Send."}</p>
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
  const id = useId();
  return <RecordCard>
    <h3 id="new-note" tabIndex={-1} className="font-semibold">New note</h3>
    <form method="post" action="/notes/drafts" className="space-y-4">
      <input type="hidden" name="report" value={reportId} />
      <input type="hidden" name="version" value={version} />
      <FieldGroup className="gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field className="gap-2">
            <FieldLabel htmlFor={id + "-kind"}>Target kind</FieldLabel>
            <NativeSelect id={id + "-kind"} name="kind" defaultValue={values?.kind} className="text-base md:text-sm">
              {noteKinds.map((kind) => <NativeSelectOption key={kind} value={kind}>{kind}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field className="gap-2">
            <FieldLabel htmlFor={id + "-target"}>Target</FieldLabel>
            <Input id={id + "-target"} name="target" defaultValue={values?.target}
              placeholder="evidence, options:1, timer-flow, question" aria-describedby={id + "-target-help"} />
          </Field>
        </div>
        <FieldDescription id={id + "-target-help"}>
          Name a section ID, a table target as table:row, a diagram ID, or a question ID.
        </FieldDescription>
        <Field className="gap-2">
          <FieldLabel htmlFor={id + "-text"}>Note</FieldLabel>
          <Textarea id={id + "-text"} name="text" defaultValue={values?.text} rows={3} />
        </Field>
        {canSelect ? <Field className="gap-2">
          <FieldLabel htmlFor={id + "-selected"}>Proposed selection, for a decision target only</FieldLabel>
          <Input id={id + "-selected"} name="selected" defaultValue={values?.selected} placeholder="retry" />
        </Field> : null}
      </FieldGroup>
      <Button type="submit">Save draft</Button>
    </form>
  </RecordCard>;
}

export function NotesSection({ report, notes, controls, canSelect, message, draftForm }: {
  readonly report: Report; readonly notes: NotesForRevision; readonly canSelect: boolean;
  readonly controls: boolean; readonly message?: string | undefined;
  readonly draftForm?: DraftFormValues | undefined;
}): ReactElement {
  return <Section id="notes" title="Review notes">
    {message ? <FormError>{message}</FormError> : null}
    {notes.sent.length ? notes.sent.map((note) => <SentCard key={note.noteId} note={note} report={report} live={controls} />)
      : <p className="text-sm text-muted-foreground">No sent notes on this revision.</p>}
    {controls ? <>
      {notes.drafts.map((note) => <DraftCard key={note.draftId} note={note} report={report}
        locked={isChoiceLocked(notes.sent, note.target, note.selectedOptionId)} />)}
      <NewDraftForm reportId={report.reportId} version={report.version} canSelect={canSelect} values={draftForm} />
    </> : null}
  </Section>;
}

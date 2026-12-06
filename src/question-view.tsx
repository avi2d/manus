import { useId, type ReactElement } from "react";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import { Field, FieldLabel, FieldSet } from "./components/ui/field.tsx";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import type { Report } from "./board.ts";
import { recommendationKey, type QuestionReview } from "./decision-review.ts";
import { Markdown } from "./markdown-view.tsx";
import type { ReportQuestion } from "./note-targets.ts";
import type { SentChoice } from "./notes.ts";
import type { DraftFormValues } from "./notes-view.tsx";
import { Disclosure, FormError, Link, RecordCard, Section } from "./page-ui.tsx";

export type RecommendationReceipt = { readonly skippedSent: readonly string[] };

type QuestionFailure = { readonly values: DraftFormValues; readonly message: string | undefined };

function QuestionOptions({ question, selectable, details, selected }: {
  readonly question: ReportQuestion; readonly selectable: boolean; readonly details: boolean; readonly selected: string | undefined;
}) {
  const { recommendation } = question;
  return <ul role="list" className="divide-y">
    {question.options.map(({ optionId, label, result }) => <li key={optionId} className="space-y-1 py-2">
      <div className="flex flex-wrap items-center gap-2">
        {selectable ? <FieldLabel className="min-h-8 min-w-0 items-start py-1 text-base font-semibold">
          <Input type="radio" name="selected" value={optionId} required defaultChecked={optionId === selected}
            className="mt-0.5 size-4 shrink-0 rounded-full border-0 p-0 accent-primary shadow-none" />
          <span className="min-w-0 wrap-break-word"><Markdown text={label} inline /></span>
        </FieldLabel> : <strong><Markdown text={label} inline /></strong>}
        {optionId === recommendation.optionId ? <Badge variant="outline">Recommended</Badge> : null}
      </div>
      {details ? <>
        <Markdown text={result} />
        {optionId === recommendation.optionId && result !== recommendation.basis
          ? <div className="text-sm text-muted-foreground"><Markdown text={recommendation.basis} /></div> : null}
      </> : null}
    </li>)}
  </ul>;
}

export function ChoiceReceipt({ choice }: { readonly choice: SentChoice }): ReactElement {
  const { answer, firstmate, options, selectedOptionId } = choice;
  const pending = firstmate?.state === "pending";
  const label = options?.find((option) => option.optionId === selectedOptionId)?.label ?? selectedOptionId;
  return <div className="space-y-1 text-sm">
    <p>{pending ? "Saved: " : "Sent: "}<Markdown text={label} inline /></p>
    <p className="text-muted-foreground">Chosen by: Local reviewer</p>
    {answer ? <div>
      <p className="font-medium">Agent reply</p>
      <Markdown text={answer.text} />
    </div> : pending ? <p className="text-muted-foreground">
      Delivery to Firstmate is not confirmed. <Link href={`#note-${choice.noteId}`}>View receipt</Link>
    </p> : <p className="text-muted-foreground">Waiting for the agent reply.</p>}
  </div>;
}

function QuestionCard({ review, report, canChoose, failure }: {
  readonly review: QuestionReview; readonly report: Report; readonly canChoose: boolean;
  readonly failure: QuestionFailure | undefined;
}) {
  const { question, choice } = review;
  const anchor = `question-${question.questionId}`;
  const heading = `question-prompt:${question.questionId}`;
  const details = report.type === "brief";
  const noteField = useId();
  return <RecordCard id={anchor}>
    <h4 id={heading} className="font-semibold"><Markdown text={question.question} inline /></h4>
    {choice ? <ChoiceReceipt choice={choice} /> : null}
    {failure?.message ? <FormError>{failure.message}</FormError> : null}
    {canChoose && !choice ? <form method="post" action={`/notes/drafts#${anchor}`} className="space-y-3">
      <input type="hidden" name="report" value={report.reportId} />
      <input type="hidden" name="version" value={report.version} />
      <input type="hidden" name="kind" value="decision" />
      <input type="hidden" name="target" value={question.questionId} />
      <input type="hidden" name="from-question" value="yes" />
      <FieldSet aria-labelledby={heading}>
        <QuestionOptions question={question} selectable details={details} selected={failure?.values.selected} />
      </FieldSet>
      <Field className="gap-2">
        <FieldLabel htmlFor={noteField}>Note (optional)</FieldLabel>
        <Textarea id={noteField} name="text" defaultValue={failure?.values.text} rows={2} />
      </Field>
      <Button type="submit">Save decision draft</Button>
      <p className="text-sm text-muted-foreground">The agent receives your choice only when you press Send in Review notes.</p>
    </form> : details ? choice
      ? <Disclosure label="Options considered"><QuestionOptions question={question} selectable={false} details selected={undefined} /></Disclosure>
      : <QuestionOptions question={question} selectable={false} details selected={undefined} /> : null}
  </RecordCard>;
}

function RecommendationForm({ report }: { readonly report: Report }) {
  return <form method="post" action="/notes/recommendations#questions" className="space-y-2">
    <input type="hidden" name="report" value={report.reportId} />
    <input type="hidden" name="version" value={report.version} />
    <input type="hidden" name="key" value={recommendationKey(report)} />
    <Button type="submit">Do all as recommended</Button>
    <p className="text-sm text-muted-foreground">Sends the recommended choices now, without saving drafts.</p>
  </form>;
}

function SkippedQuestions({ reviews, receipt }: {
  readonly reviews: readonly QuestionReview[]; readonly receipt: RecommendationReceipt | undefined;
}) {
  const skipped = reviews.flatMap(({ question, choice, draft }) => {
    if (choice && (receipt === undefined || receipt.skippedSent.includes(question.questionId))) {
      const reason = choice.firstmate?.state === "pending" ? "Choice saved" : "Already sent";
      return [{ question, reason, href: `#question-${question.questionId}` }];
    }
    if (!choice && draft) return [{ question, reason: "Your draft is not sent yet", href: `#draft-${draft.draftId}` }];
    return [];
  });
  if (!skipped.length) return null;
  return <RecordCard>
    <p className="text-sm font-medium">{receipt ? "Skipped" : "Won’t send"}</p>
    <ul className="list-disc space-y-1 ps-5 text-sm text-muted-foreground">
      {skipped.map(({ question, reason, href }) => <li key={question.questionId}>
        {reason}: <Link href={href}><Markdown text={question.question} inline /></Link>
      </li>)}
    </ul>
  </RecordCard>;
}

export function Questions({ report, reviews, canChoose, failure, receipt, recommendationError }: {
  readonly report: Report; readonly reviews: readonly QuestionReview[]; readonly canChoose: boolean;
  readonly failure: QuestionFailure | undefined; readonly receipt: RecommendationReceipt | undefined;
  readonly recommendationError: string | undefined;
}): ReactElement | null {
  if (!reviews.length || (report.type === "option-choice" && !canChoose && !reviews.some(({ choice }) => choice))) return null;
  const canSendRecommendations = canChoose && reviews.some(({ choice, draft }) => !choice && !draft);
  return <Section id="questions" title={reviews.length === 1 ? "Question" : "Questions"} level={3}>
    {recommendationError ? <FormError>{recommendationError}</FormError> : null}
    {canSendRecommendations ? <RecommendationForm report={report} /> : null}
    {canChoose || receipt ? <SkippedQuestions reviews={reviews} receipt={receipt} /> : null}
    {reviews.map((review) => <QuestionCard key={review.question.questionId} review={review} report={report}
      canChoose={canChoose} failure={failure?.values.target === review.question.questionId ? failure : undefined} />)}
  </Section>;
}

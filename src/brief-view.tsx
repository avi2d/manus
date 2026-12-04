import { createElement, useId, type ReactElement, type ReactNode } from "react";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import { Field, FieldLabel, FieldSet } from "./components/ui/field.tsx";
import { Input } from "./components/ui/input.tsx";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { bodyDiagramKey, bodyDiagrams, bodyText, type BodyNode, type BodyTag } from "./body-parts.ts";
import type { Brief } from "./brief.ts";
import type { DraftFormValues } from "./notes-view.tsx";
import { pendingDecisionChoice, type SentNote } from "./notes.ts";
import { DiagramFigure, type DiagramAssets } from "./diagram-view.tsx";
import { Markdown } from "./markdown-view.tsx";
import { FormError, RecordCard, Section } from "./page-ui.tsx";

type BodyDiagram = ReturnType<typeof bodyDiagrams>[number];

export function openingBodyDiagram(report: Brief): BodyDiagram | undefined {
  return bodyDiagrams(report.body)[0];
}

function BodyDiagramFigure({ diagram, assets }: {
  readonly diagram: BodyDiagram; readonly assets: DiagramAssets | undefined;
}): ReactElement {
  const { key, node } = diagram;
  return <DiagramFigure name={key} title={node.title} source={node.source} description={node.description}
    image={assets?.images.get(key)} error={assets?.errors.get(key)} />;
}

function shiftedHeading(tag: string): string {
  return tag === "h2" ? "h3" : tag === "h3" ? "h4" : tag;
}

function part(
  node: BodyNode, path: readonly number[], assets: DiagramAssets | undefined, openingDiagram?: BodyDiagram,
): ReactNode {
  const key = path.at(-1);
  if ("text" in node) return node.text;
  if (node.tag === "br") return <br key={key} />;
  if (node.tag === "diagram") {
    const name = bodyDiagramKey(path);
    return name === openingDiagram?.key ? null : <BodyDiagramFigure key={key} diagram={{ key: name, node }} assets={assets} />;
  }
  const children = node.children.map((child, index) => part(child, [...path, index], assets, openingDiagram));
  if ((node.tag === "section" || node.tag === "figure") && node.children.every((child, index) =>
    children[index] === null || ("text" in child ? !child.text.trim()
      : node.tag === "section" ? child.tag === "h2" || child.tag === "h3" : child.tag === "figcaption"))) return null;
  if (node.tag === "a") return <a key={key} href={node.href} className="text-link">{children}</a>;
  if (node.tag === "table") {
    const [caption] = node.children;
    const label = caption ? bodyText(caption).trim() || "Report table" : "Report table";
    return <Table key={key} className="caption-top" containerProps={{
      role: "region", "aria-label": label, tabIndex: 0, className: "report-table",
    }}>{children}</Table>;
  }
  return bodyElement(node.tag, key, children);
}

function bodyElement(tag: Exclude<BodyTag, "a" | "br" | "diagram" | "table">, key: number | undefined, children: ReactNode): ReactElement {
  if (tag === "caption") return <TableCaption key={key} className="mt-0 px-3 py-2 text-left font-semibold text-foreground">{children}</TableCaption>;
  if (tag === "thead") return <TableHeader key={key}>{children}</TableHeader>;
  if (tag === "tbody") return <TableBody key={key}>{children}</TableBody>;
  if (tag === "tr") return <TableRow key={key} className="hover:bg-transparent">{children}</TableRow>;
  if (tag === "th") return <TableHead key={key} scope="col" className="h-auto min-w-24 max-w-72 px-3 py-2 align-top whitespace-normal">{children}</TableHead>;
  if (tag === "td") return <TableCell key={key} className="h-auto min-w-24 max-w-72 px-3 py-2 align-top whitespace-normal">{children}</TableCell>;
  return createElement(shiftedHeading(tag), { key }, children);
}

type BriefParts = {
  readonly report: Brief;
  readonly assets: DiagramAssets | undefined;
  readonly openingDiagram: BodyDiagram | undefined;
};

export function BriefOpening({ report, assets, openingDiagram }: BriefParts): ReactElement {
  const [context] = report.body;
  return <div className="space-y-4">
    <section aria-labelledby="decision-context" className="min-w-0">
      <h2 id="decision-context" className="sr-only">Decision context</h2>
      <div className="brief-theses markdown">{context ? part(context, [0], assets) : null}</div>
    </section>
    {openingDiagram ? <BodyDiagramFigure diagram={openingDiagram} assets={assets} /> : null}
  </div>;
}

export function BriefBody({ report, assets, openingDiagram }: BriefParts): ReactElement | null {
  const details = report.body.slice(1).map((node, index) => part(node, [index + 1], assets, openingDiagram));
  return details.some((detail) => detail !== null) ? <div className="report-body markdown">{details}</div> : null;
}

type Question = Brief["questions"][number];

type QuestionFailure = { readonly values: DraftFormValues; readonly message: string | undefined };

function QuestionOptions({ question, selectable, selected }: {
  readonly question: Question; readonly selectable: boolean; readonly selected?: string | undefined;
}) {
  return <ul role="list" className="divide-y">
    {question.options.map(({ optionId, label, result }) => <li key={optionId} className="space-y-1 py-2">
      <div className="flex flex-wrap items-center gap-2">
        {selectable ? <FieldLabel className="min-h-8 min-w-0 items-start py-1 text-base font-semibold">
          <Input type="radio" name="selected" value={optionId} required defaultChecked={optionId === selected}
            className="mt-0.5 size-4 shrink-0 rounded-full border-0 p-0 accent-primary shadow-none" />
          <span className="min-w-0 wrap-break-word"><Markdown text={label} inline /></span>
        </FieldLabel> : <strong><Markdown text={label} inline /></strong>}
        {optionId === question.recommendation.optionId ? <Badge variant="outline">Recommended</Badge> : null}
      </div>
      <Markdown text={result} />
      {optionId === question.recommendation.optionId && result !== question.recommendation.basis
        ? <div className="text-sm text-muted-foreground"><Markdown text={question.recommendation.basis} /></div> : null}
    </li>)}
  </ul>;
}

function BriefQuestion({ question, revision, failure, pending }: {
  readonly question: Question;
  readonly revision: Pick<Brief, "reportId" | "version"> | undefined;
  readonly failure: QuestionFailure | undefined;
  readonly pending: SentNote | undefined;
}) {
  const anchor = `question-${question.questionId}`;
  const heading = `question-prompt:${question.questionId}`;
  const noteField = useId();
  const sentLabel = pending?.options?.find((option) => option.optionId === pending.selectedOptionId)?.label ?? pending?.selectedOptionId;
  return <RecordCard id={anchor}>
    <h4 id={heading} className="font-semibold"><Markdown text={question.question} inline /></h4>
    {pending && sentLabel ? <div className="space-y-1 text-sm">
      <p>Sent: <Markdown text={sentLabel} inline /></p>
      <p className="text-muted-foreground">Waiting for the agent reply.</p>
      {revision ? <p className="text-muted-foreground">To change your mind, send a text note without a selection in Review notes.</p> : null}
    </div> : null}
    {failure?.message ? <FormError>{failure.message}</FormError> : null}
    {revision && !pending ? <form method="post" action={`/notes/drafts#${anchor}`} className="space-y-3">
      <input type="hidden" name="report" value={revision.reportId} />
      <input type="hidden" name="version" value={revision.version} />
      <input type="hidden" name="kind" value="decision" />
      <input type="hidden" name="target" value={question.questionId} />
      <input type="hidden" name="from-question" value="yes" />
      <FieldSet aria-labelledby={heading}>
        <QuestionOptions question={question} selectable selected={failure?.values.selected} />
      </FieldSet>
      <Field className="gap-2">
        <FieldLabel htmlFor={noteField}>Note (optional)</FieldLabel>
        <Textarea id={noteField} name="text" defaultValue={failure?.values.text} rows={2} />
      </Field>
      <Button type="submit">Save decision draft</Button>
      <p className="text-sm text-muted-foreground">The agent receives your choice only when you press Send in Review notes.</p>
    </form> : <QuestionOptions question={question} selectable={false} />}
  </RecordCard>;
}

export function BriefQuestions({ questions, revision, failure, sent }: {
  readonly questions: Brief["questions"];
  readonly revision?: Pick<Brief, "reportId" | "version"> | undefined;
  readonly failure?: QuestionFailure | undefined;
  readonly sent?: readonly SentNote[] | undefined;
}): ReactElement | null {
  if (!questions.length) return null;
  return <Section id="questions" title={questions.length === 1 ? "Question" : "Questions"} level={3}>
    {questions.map((question) => <BriefQuestion key={question.questionId} question={question} revision={revision}
      failure={failure?.values.target === question.questionId ? failure : undefined}
      pending={pendingDecisionChoice(sent ?? [], question.questionId)} />)}
  </Section>;
}

import type { ReactElement } from "react";
import type { Decision, Report } from "./board.ts";
import { Markdown } from "./markdown-view.tsx";
import { Actor, Disclosure, Field, Link, RecordCard, Section, TextField } from "./page-ui.tsx";
import { optionAnchor } from "./report-links.tsx";
import { Badge } from "./ui.tsx";

type Choice = Extract<Report, { type: "option-choice" }>;

function sharesOptions(report: Report, decision: Decision): report is Choice {
  return report.type === "option-choice" &&
    report.question === decision.question &&
    report.options.length === decision.options.length &&
    decision.options.every((option) => report.options.some((offered) =>
      offered.optionId === option.optionId && offered.label === option.label && offered.result === option.result));
}

function OptionLink({ report, id }: { readonly report: Choice; readonly id: string }) {
  return <Link href={`#${optionAnchor(id)}`}>Option {report.options.findIndex((option) => option.optionId === id) + 1}</Link>;
}

function DecisionOptions({ decision }: { readonly decision: Decision }) {
  return <ul role="list" className="divide-y">
    {decision.options.map((option) => <li key={option.optionId} className="space-y-1 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <strong><Markdown text={option.label} inline /></strong>
        {option.optionId === decision.selectedOptionId ? <Badge variant="outline">Selected</Badge> : null}
        {option.optionId === decision.recommendation.optionId ? <Badge variant="outline">Recommended</Badge> : null}
      </div>
      <Markdown text={option.result} />
      {option.optionId === decision.recommendation.optionId && option.result !== decision.recommendation.basis
        ? <div className="text-sm text-muted-foreground"><Markdown text={decision.recommendation.basis} /></div> : null}
    </li>)}
  </ul>;
}

function DecisionReason({ decision }: { readonly decision: Decision }) {
  if (!decision.reason) return null;
  return decision.reason === decision.recommendation.basis
    ? <Field label="Reason">Same as the recommendation</Field>
    : <TextField label="Reason" text={decision.reason} />;
}

function RecordedDecision({ decision, report }: { readonly decision: Decision; readonly report: Report }) {
  const shared = sharesOptions(report, decision) ? report : undefined;
  const recommended = decision.recommendation;
  const showRecommendation = shared && (shared.recommendation.optionId !== recommended.optionId ||
    shared.recommendation.basis !== recommended.basis);
  return <RecordCard id={`decision-${decision.decisionId}`}>
    {shared ? <dl className="space-y-3">
      <Field label="Selected"><OptionLink report={shared} id={decision.selectedOptionId} /></Field>
      {showRecommendation ? <Field label="Recommended">
        <OptionLink report={shared} id={recommended.optionId} />
        {shared.recommendation.basis !== recommended.basis ? <Markdown text={recommended.basis} /> : null}
      </Field> : null}
    </dl> : <>
      {decision.question !== report.subject && !(report.type === "option-choice" && decision.question === report.question)
        ? <h4 className="font-semibold"><Markdown text={decision.question} inline /></h4> : null}
      <DecisionOptions decision={decision} />
    </>}
    <dl className="space-y-3">
      <Field label="Decided by"><Actor value={decision.decidedBy} /></Field>
      <DecisionReason decision={decision} />
    </dl>
    <Disclosure label="Decision details">
      <dl><Field label="Decided at"><time dateTime={decision.decidedAt}>{decision.decidedAt}</time></Field></dl>
    </Disclosure>
  </RecordCard>;
}

export function Decisions({ decisions, report }: { readonly decisions: readonly Decision[]; readonly report: Report }): ReactElement | null {
  return decisions.length ? <Section id="decisions" title={decisions.length === 1 ? "Decision" : "Decisions"} level={3}>
    {decisions.map((decision) => <RecordedDecision key={decision.decisionId} decision={decision} report={report} />)}
  </Section> : null;
}

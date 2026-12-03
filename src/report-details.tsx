import type { ReactElement, ReactNode } from "react";
import type { LegacyReport as Report } from "./board.ts";
import { DiagramFigure, type DiagramAssets } from "./diagram-view.tsx";
import { Markdown } from "./markdown-view.tsx";
import { Actor, Disclosure, Field, Link, RecordCard, Section, Subsection, TextField } from "./page-ui.tsx";
import { claimId, claimStatement, EvidenceLink, optionAnchor, StatementLink } from "./report-links.tsx";
import { Badge } from "./ui.tsx";

type OfType<T extends Report["type"]> = Extract<Report, { type: T }>;

function TextList({ texts }: { readonly texts: readonly string[] }) {
  return <ul className="list-disc space-y-2 ps-5">{[...new Set(texts)].map((text) =>
    <li key={text}><Markdown text={text} /></li>)}</ul>;
}

function Research({ report }: { readonly report: OfType<"research"> }) {
  return <RecordCard>
    <Disclosure label="Method"><Markdown text={report.method} /></Disclosure>
  </RecordCard>;
}

function ComparisonRow({ label, count, children }: {
  readonly label: ReactNode; readonly count: number; readonly children: ReactNode;
}) {
  return <tbody>
    <tr className="border-t bg-muted">
      <th scope="rowgroup" colSpan={count} className="px-2 py-1.5 text-sm font-medium">{label}</th>
    </tr>
    <tr>{children}</tr>
  </tbody>;
}

function Choice({ report, showQuestion }: { readonly report: OfType<"option-choice">; readonly showQuestion: boolean }) {
  const { options, recommendation } = report;
  const [firstOption] = options;
  const sameReversibility = options.every((option) => option.reversibility === firstOption.reversibility);
  const basisClaim = report.claims.find((claim) => claim.text === recommendation.basis);
  const basisStatement = basisClaim ? claimStatement(report, basisClaim) : undefined;
  const cell = "px-2 py-3 align-top";
  const scroll = options.length > 2;
  return <>
    {showQuestion && report.question !== report.subject ? <Markdown text={report.question} /> : null}
    <RecordCard>
      <div className="overflow-x-auto" role={scroll ? "region" : undefined} aria-label={scroll ? "Option comparison" : undefined}
        tabIndex={scroll ? 0 : undefined}>
        <table className="w-full table-fixed text-left">
          <thead><tr>
            {options.map((option, index) => <th id={optionAnchor(option.optionId)} key={option.optionId} scope="col" tabIndex={-1}
              className={`${cell} pt-0 font-semibold ${scroll ? "w-36" : ""}`}>
              <p><span className="text-sm text-muted-foreground">{index + 1}. </span><Markdown text={option.label} inline /></p>
              {option.optionId === recommendation.optionId ? <p className="mt-1 text-sm font-medium text-muted-foreground">Recommended</p> : null}
            </th>)}
          </tr></thead>
          <ComparisonRow label="Result" count={options.length}>{options.map((option) =>
            <td key={option.optionId} className={cell}><Markdown text={option.result} /></td>)}</ComparisonRow>
          <ComparisonRow label="Reversibility" count={options.length}>
            {sameReversibility
              ? <td colSpan={options.length} className={cell}><Markdown text={firstOption.reversibility} /></td>
              : options.map((option) => <td key={option.optionId} className={cell}><Markdown text={option.reversibility} /></td>)}
          </ComparisonRow>
          {report.criteria.map((criterion) => <ComparisonRow key={criterion.criterionId} count={options.length}
            label={<Markdown text={criterion.label} inline />}>
            {options.map((option) => {
              const assessment = option.assessments.find((item) => item.criterionId === criterion.criterionId);
              return <td key={option.optionId} className={cell}>{assessment ? <Markdown text={assessment.result} /> : null}</td>;
            })}
          </ComparisonRow>)}
        </table>
      </div>
      <dl><Field label="Why this option">
        {basisStatement ? <StatementLink report={report} statement={basisStatement} />
          : basisClaim ? <Link href={`#${claimId(basisClaim.claimId)}`}>See supporting claim</Link> : <Markdown text={recommendation.basis} />}
      </Field></dl>
    </RecordCard>
  </>;
}

const checkLabel = { passed: "Passed", failed: "Failed", "not-run": "Not run" } as const;

function ReviewChecks({ report, checks }: {
  readonly report: OfType<"review">; readonly checks: OfType<"review">["requiredChecks"];
}) {
  return checks.length ? <Subsection title="Checks">
    <ul role="list" className="divide-y">
      {checks.map((check, index) => <li key={index} className="space-y-1 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium"><Markdown text={check.name} inline /></span>
          <Badge variant="outline" className={check.status === "failed" ? "border-red-500/60 text-foreground" : "text-muted-foreground"}>
            {checkLabel[check.status]}
          </Badge>
        </div>
        {check.status === "not-run" ? <Markdown text={check.reason} /> : <EvidenceLink report={report} id={check.evidenceId} />}
      </li>)}
    </ul>
  </Subsection> : null;
}

function Review({ report }: { readonly report: OfType<"review"> }) {
  const shaInEvidence = report.evidence.some((record) => record.artifactVersion === report.sha);
  return <RecordCard>
    <ReviewChecks report={report} checks={report.requiredChecks.filter((check) => check.status !== "not-run")} />
    <Disclosure label="Change details"><dl className="space-y-3">
      {!shaInEvidence ? <Field label="Commit SHA"><code>{report.sha}</code></Field> : null}
      <TextField label="Change" text={report.change} />
    </dl></Disclosure>
  </RecordCard>;
}

function StatusSteps({ report }: { readonly report: OfType<"status"> }) {
  return report.remainingSteps.length ? <RecordCard>
    <Subsection title="Steps">
      <ol className="list-decimal space-y-3 ps-5">
        {report.remainingSteps.map(({ step, check }, index) => <li key={index} className="space-y-1">
          <Markdown text={step} /><dl><TextField label="Check" text={check} /></dl>
        </li>)}
      </ol>
    </Subsection>
  </RecordCard> : null;
}

export function StatusReplies({ report, active }: { readonly report: OfType<"status">; readonly active: boolean }): ReactElement | null {
  const owner = active ? report.nextStepOwner : null;
  const showOwner = owner && !report.waitingOn.some(({ owner: item }) => item.name === owner.name && item.kind === owner.kind);
  if (!showOwner && !report.waitingOn.length) return null;
  return <>
    {showOwner ? <RecordCard><dl><Field label="Owner"><Actor value={owner} /></Field></dl></RecordCard> : null}
    {report.waitingOn.length ? <Section id="replies-needed" title="Replies needed" level={3}>
      <RecordCard><ul className="list-disc space-y-2 ps-5">
        {report.waitingOn.map(({ owner: respondent, response }, index) =>
          <li key={index}><p className="font-medium"><Actor value={respondent} /></p><Markdown text={response} /></li>)}
      </ul></RecordCard>
    </Section> : null}
  </>;
}

export function ReportFacts({ report }: { readonly report: Report }): ReactElement | null {
  switch (report.type) {
    case "research": return report.notChecked.length || report.question !== report.subject
      ? <Section id="open-research" title="Open research" level={3}>
        <RecordCard>
          {report.question !== report.subject ? <dl><TextField label="Question" text={report.question} /></dl> : null}
          {report.notChecked.length ? <Subsection title="Not tested"><TextList texts={report.notChecked} /></Subsection> : null}
        </RecordCard>
      </Section> : null;
    case "review": {
      const checks = report.requiredChecks.filter((check) => check.status === "not-run");
      return checks.length ? <Section id="open-checks" title="Checks still open" level={3}>
        <RecordCard><ReviewChecks report={report} checks={checks} /></RecordCard>
      </Section> : null;
    }
    case "status": return <Section id="details" title="Open work" level={3}><StatusSteps report={report} /></Section>;
    case "option-choice":
    case "visual-review": return null;
  }
}

export function ReportConstraints({ report }: { readonly report: Report }): ReactElement | null {
  switch (report.type) {
    case "research": return report.assumptions.length ? <Section id="assumptions" title="Assumptions" level={3}>
      <RecordCard><TextList texts={report.assumptions} /></RecordCard>
    </Section> : null;
    case "review": return <Section id="review-constraints" title="Risk and rollback" level={3}>
      <RecordCard><dl className="space-y-3">
        <TextField label="Risk" text={report.risk} />
        <TextField label="Rollback" text={report.rollback} />
      </dl></RecordCard>
    </Section>;
    case "status": return report.uncertainties.length ? <Section id="unknowns" title="Unknowns" level={3}>
      <RecordCard><ul className="list-disc space-y-3 ps-5">
        {report.uncertainties.map(({ unknown, firstCheck }, index) => <li key={index} className="space-y-1">
          <Markdown text={unknown} /><dl><TextField label="First check" text={firstCheck} /></dl>
        </li>)}
      </ul></RecordCard>
    </Section> : null;
    case "visual-review": return <Section id="details" title="Comparison details" level={3}><VisualReview report={report} /></Section>;
    case "option-choice": return null;
  }
}

function VisualReview({ report }: { readonly report: OfType<"visual-review"> }) {
  return <RecordCard>
    <Disclosure label="Test setup"><dl className="space-y-3">
      <TextField label="Input" text={report.input} />
      <TextField label="Browser" text={report.browser} />
      <Field label="Viewport">{report.viewport.width} × {report.viewport.height} CSS px</Field>
    </dl></Disclosure>
  </RecordCard>;
}

export function Diagrams({ report, assets }: { readonly report: Report; readonly assets?: DiagramAssets | undefined }): ReactElement {
  const { diagrams } = report;
  return <Section id="diagrams" title={diagrams.length === 1 ? "Diagram" : "Diagrams"} level={3}>
    {diagrams.map((diagram) => <div key={diagram.diagramId}>
      <DiagramFigure id={`diagram-${diagram.diagramId}`} name={diagram.diagramId}
        title={diagram.title} source={diagram.source} description={diagram.description}
        image={assets?.images.get(diagram.diagramId)} error={assets?.errors.get(diagram.diagramId)} />
      {diagram.evidenceIds?.length ? <ul role="list" className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
        {diagram.evidenceIds.map((id) => <li key={id}><EvidenceLink report={report} id={id} /></li>)}
      </ul> : null}
    </div>)}
  </Section>;
}

export function ReportDetails({ report, showChoiceQuestion }: {
  readonly report: OfType<"research" | "option-choice" | "review">; readonly showChoiceQuestion: boolean;
}): ReactElement {
  switch (report.type) {
    case "research": return <Section id="details" title="Research notes" level={3}><Research report={report} /></Section>;
    case "option-choice": return <Section id="details" title="Compare options" level={3}><Choice report={report} showQuestion={showChoiceQuestion} /></Section>;
    case "review": return <Section id="details" title="Review" level={3}><Review report={report} /></Section>;
  }
}

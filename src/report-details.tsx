import type { ReactElement, ReactNode } from "react";
import { Badge } from "./components/ui/badge.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table.tsx";
import type { LegacyReport as Report } from "./board.ts";
import { DiagramFigure, type DiagramAssets } from "./diagram-view.tsx";
import { Markdown } from "./markdown-view.tsx";
import { Actor, Disclosure, Field, RecordCard, Section, Subsection, TextField } from "./page-ui.tsx";
import { recommendationClaim, ResultClaimLabel } from "./report-claims.tsx";
import { claimStatement, EvidenceLink, EvidenceMarker, optionAnchor, StatementLink } from "./report-links.tsx";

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
  return <TableBody>
    <TableRow className="bg-muted hover:bg-muted">
      <TableHead scope="rowgroup" colSpan={count} className="h-auto py-1.5 whitespace-normal">{label}</TableHead>
    </TableRow>
    <TableRow className="hover:bg-transparent">{children}</TableRow>
  </TableBody>;
}

function RecommendationBasis({ report }: { readonly report: OfType<"option-choice"> }) {
  const claim = recommendationClaim(report);
  const statement = claim ? claimStatement(report, claim) : undefined;
  return <Field label="Why this option">
    {claim ? <ResultClaimLabel claim={claim} /> : null}
    {statement?.place === "conclusion" ? <StatementLink report={report} statement={statement} /> : <p>
      <Markdown text={report.recommendation.basis} inline />
      {statement ? <EvidenceMarker report={report} id={statement.evidenceId} /> : null}
    </p>}
  </Field>;
}

function Choice({ report, showQuestion }: { readonly report: OfType<"option-choice">; readonly showQuestion: boolean }) {
  const { options, recommendation } = report;
  const [firstOption] = options;
  const sameReversibility = options.every((option) => option.reversibility === firstOption.reversibility);
  const cell = "px-2 py-3 align-top whitespace-normal";
  const scroll = options.length > 2;
  return <>
    {showQuestion && report.question !== report.subject ? <Markdown text={report.question} /> : null}
    <RecordCard>
      <Table className="table-fixed text-left" containerProps={scroll ? {
        role: "region", "aria-label": "Option comparison", tabIndex: 0, className: "overscroll-x-contain",
      } : {}}>
        <TableHeader><TableRow className="hover:bg-transparent">
          {options.map((option, index) => <TableHead id={optionAnchor(option.optionId)} key={option.optionId} scope="col" tabIndex={-1}
            className={`${cell} h-auto pt-0 font-semibold ${scroll ? "w-36" : ""}`}>
            <p><span className="text-muted-foreground">{index + 1}. </span><Markdown text={option.label} inline /></p>
            {option.optionId === recommendation.optionId ? <Badge variant="outline" className="mt-1 max-w-full whitespace-normal">
              Recommended
            </Badge> : null}
          </TableHead>)}
        </TableRow></TableHeader>
        <ComparisonRow label="Result" count={options.length}>{options.map((option) =>
          <TableCell key={option.optionId} className={cell}><Markdown text={option.result} /></TableCell>)}</ComparisonRow>
        <ComparisonRow label="Reversibility" count={options.length}>
          {sameReversibility
            ? <TableCell colSpan={options.length} className={cell}><Markdown text={firstOption.reversibility} /></TableCell>
            : options.map((option) => <TableCell key={option.optionId} className={cell}><Markdown text={option.reversibility} /></TableCell>)}
        </ComparisonRow>
        {report.criteria.map((criterion) => <ComparisonRow key={criterion.criterionId} count={options.length}
          label={<Markdown text={criterion.label} inline />}>
          {options.map((option) => {
            const assessment = option.assessments.find((item) => item.criterionId === criterion.criterionId);
            return <TableCell key={option.optionId} className={cell}>{assessment ? <Markdown text={assessment.result} /> : null}</TableCell>;
          })}
        </ComparisonRow>)}
      </Table>
      <dl><RecommendationBasis report={report} /></dl>
    </RecordCard>
  </>;
}

const checkLabel = { passed: "Passed", failed: "Failed", "not-run": "Not run" } as const;

function ReviewChecks({ report }: { readonly report: OfType<"review"> }) {
  const checks = report.requiredChecks;
  return checks.length ? <Subsection title="Checks">
    <ul role="list" className="divide-y">
      {checks.map((check, index) => <li key={index} className="space-y-1 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium"><Markdown text={check.name} inline /></span>
          <Badge variant={check.status === "failed" ? "destructive" : "outline"}>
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
    <ReviewChecks report={report} />
    <Disclosure label="Change details"><dl className="space-y-3">
      {!shaInEvidence ? <Field label="Commit SHA"><code>{report.sha}</code></Field> : null}
      <TextField label="Change" text={report.change} />
    </dl></Disclosure>
  </RecordCard>;
}

function StatusSteps({ report, showChecks = false }: { readonly report: OfType<"status">; readonly showChecks?: boolean }) {
  return report.remainingSteps.length ? <RecordCard>
    <Subsection title={showChecks ? "Checks for remaining steps" : "Steps"}>
      <ol className="list-decimal space-y-3 ps-5">
        {report.remainingSteps.map(({ step, check }, index) => <li key={index} className="space-y-1">
          <Markdown text={step} />{showChecks ? <Markdown text={check} /> : null}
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
    case "status": return report.remainingSteps.length
      ? <Section id="details" title="Open work" level={3}><StatusSteps report={report} /></Section> : null;
    case "review": {
      const open = report.requiredChecks.filter((check) => check.status === "not-run").map((check) => check.name);
      return open.length ? <Section id="open-checks" title="Checks still open" level={3}>
        <TextList texts={open} />
      </Section> : null;
    }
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
        {report.uncertainties.map(({ unknown }, index) => <li key={index}><Markdown text={unknown} /></li>)}
      </ul></RecordCard>
    </Section> : null;
    case "visual-review":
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
    {diagrams.map((diagram) => <DiagramFigure key={diagram.diagramId} id={`diagram-${diagram.diagramId}`}
      name={diagram.diagramId} diagram={diagram} assets={assets}
      markers={diagram.evidenceIds?.map((id) => <EvidenceMarker key={id} report={report} id={id} />)} />)}
  </Section>;
}

export function ReportComparison({ report, showQuestion }: {
  readonly report: OfType<"option-choice">; readonly showQuestion: boolean;
}): ReactElement {
  return <Section id="details" title="Compare options" level={3}><Choice report={report} showQuestion={showQuestion} /></Section>;
}

export function reportChecks(report: Report): ReactElement | null {
  switch (report.type) {
    case "research": return <Section id="details" title="Research notes" level={3}><Research report={report} /></Section>;
    case "review": return <Section id="details" title="Review" level={3}><Review report={report} /></Section>;
    case "visual-review": return <Section id="details" title="Comparison details" level={3}><VisualReview report={report} /></Section>;
    case "status": return report.remainingSteps.length || report.uncertainties.length ? <>
      <StatusSteps report={report} showChecks />
      {report.uncertainties.length ? <RecordCard><Subsection title="First check for each unknown">
        <dl className="space-y-3">
          {report.uncertainties.map(({ unknown, firstCheck }, index) =>
            <Field key={index} label={<Markdown text={unknown} inline />}><Markdown text={firstCheck} /></Field>)}
        </dl>
      </Subsection></RecordCard> : null}
    </> : null;
    case "option-choice": return null;
  }
}

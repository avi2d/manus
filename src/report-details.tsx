import type { ReactElement, ReactNode } from "react";
import type { Report } from "./board.ts";
import { Markdown } from "./markdown-view.tsx";
import { Actor, Empty, Field, RecordCard, Section, Subsection, TextField } from "./page-ui.tsx";
import { ClaimLink, EvidenceLink } from "./report-links.tsx";
import { Badge } from "./ui.tsx";

type OfType<T extends Report["type"]> = Extract<Report, { type: T }>;

function List({ items, message }: {
  readonly items: readonly { readonly key: string | number; readonly content: ReactNode }[];
  readonly message: string;
}) {
  return items.length > 0
    ? <ul className="list-disc space-y-2 ps-5">{items.map(({ key, content }) => <li key={key}>{content}</li>)}</ul>
    : <Empty>{message}</Empty>;
}

function TextList({ texts, message }: { readonly texts: readonly string[]; readonly message: string }) {
  return <List message={message} items={texts.map((text, index) => ({ key: index, content: <Markdown text={text} /> }))} />;
}

function ClaimList({ report, ids, message }: {
  readonly report: Report;
  readonly ids: readonly string[];
  readonly message: string;
}) {
  return <List message={message} items={ids.map((id) => ({ key: id, content: <ClaimLink report={report} id={id} /> }))} />;
}

function Research({ report }: { readonly report: OfType<"research"> }) {
  return <RecordCard>
    <dl className="space-y-3"><TextField label="Question" text={report.question} /><TextField label="Method" text={report.method} /></dl>
    <Subsection title="Findings">
      <ClaimList report={report} ids={report.findingClaimIds} message="No findings recorded." />
    </Subsection>
    <Subsection title="Negative results">
      <ClaimList report={report} ids={report.negativeResultClaimIds} message="No negative results recorded." />
    </Subsection>
    <Subsection title="Assumptions"><TextList texts={report.assumptions} message="No assumptions recorded." /></Subsection>
    <Subsection title="What was not checked"><TextList texts={report.notChecked} message="No unchecked cases recorded." /></Subsection>
  </RecordCard>;
}

function Choice({ report }: { readonly report: OfType<"option-choice"> }) {
  const recommended = report.options.find((option) => option.optionId === report.recommendation.optionId);
  return <div className="space-y-3">
    <RecordCard>
      <Subsection title="Question"><Markdown text={report.question} /></Subsection>
      <Subsection title="Recommendation">
        <p className="font-medium"><Markdown text={recommended?.label ?? report.recommendation.optionId} inline /></p>
        <Markdown text={report.recommendation.basis} />
      </Subsection>
    </RecordCard>
    <div className="grid gap-3 sm:grid-cols-2">
      {report.options.map((option) => <RecordCard key={option.optionId}>
        <h3 className="font-semibold"><Markdown text={option.label} inline /></h3>
        <dl className="space-y-3">
          <TextField label="Result" text={option.result} />
          <TextField label="Reversibility" text={option.reversibility} />
          {report.criteria.map((criterion) => {
            const assessment = option.assessments.find((item) => item.criterionId === criterion.criterionId);
            return assessment ? <TextField key={criterion.criterionId} label={<Markdown text={criterion.label} inline />} text={assessment.result} /> : null;
          })}
        </dl>
      </RecordCard>)}
    </div>
  </div>;
}

const checkLabel = { passed: "Passed", failed: "Failed", "not-run": "Not run" } as const;

function Review({ report }: { readonly report: OfType<"review"> }) {
  return <RecordCard>
    <dl className="grid gap-4 sm:grid-cols-2">
      <Field label="Commit SHA"><code>{report.sha}</code></Field>
      <TextField label="Change" text={report.change} />
      <TextField label="Risk" text={report.risk} />
      <TextField label="Rollback" text={report.rollback} />
    </dl>
    <Subsection title="Required checks">
      <List message="No required checks recorded." items={report.requiredChecks.map((check, index) => ({
        key: index,
        content: <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium"><Markdown text={check.name} inline /></span>
            <Badge variant="outline">{checkLabel[check.status]}</Badge>
          </div>
          {check.status === "not-run" ? <Markdown text={check.reason} /> : <EvidenceLink report={report} id={check.evidenceId} />}
        </div>,
      }))} />
    </Subsection>
  </RecordCard>;
}

function Status({ report }: { readonly report: OfType<"status"> }) {
  return <RecordCard>
    <Subsection title="What changed"><ClaimList report={report} ids={report.changeClaimIds} message="No changes recorded." /></Subsection>
    <Subsection title="Remaining steps">
      <List message="No steps remain." items={report.remainingSteps.map(({ step, check }, index) => ({
        key: index, content: <dl className="space-y-2"><TextField label="Step" text={step} /><TextField label="Check" text={check} /></dl>,
      }))} />
    </Subsection>
    <Subsection title="Waiting on">
      <List message="No reply needed." items={report.waitingOn.map(({ owner, response }, index) => ({
        key: index, content: <div><p><Actor value={owner} /></p><Markdown text={response} /></div>,
      }))} />
    </Subsection>
    <Subsection title="Unknowns">
      <List message="No unknowns recorded." items={report.uncertainties.map(({ unknown, firstCheck }, index) => ({
        key: index, content: <div className="space-y-2"><Markdown text={unknown} /><dl><TextField label="First check" text={firstCheck} /></dl></div>,
      }))} />
    </Subsection>
  </RecordCard>;
}

function VisualState({ report, title, id }: { readonly report: OfType<"visual-review">; readonly title: string; readonly id: string }) {
  const evidence = report.evidence.find((record) => record.evidenceId === id);
  return <RecordCard>
    <h3 className="font-semibold">{title}</h3>
    <EvidenceLink report={report} id={id} />
    {evidence ? <dl className="space-y-3">
      <TextField label="Version" text={evidence.artifactVersion} />
      <TextField label="What is visible" text={evidence.excerpt} />
    </dl> : null}
  </RecordCard>;
}

function VisualReview({ report }: { readonly report: OfType<"visual-review"> }) {
  return <div className="space-y-3">
    <RecordCard>
      <dl className="grid gap-4 sm:grid-cols-2">
        <TextField label="Shared input" text={report.input} />
        <TextField label="Browser" text={report.browser} />
        <Field label="Viewport">{report.viewport.width} × {report.viewport.height} CSS px</Field>
        <Field label="Verdict"><Badge variant={report.verdict === "accept" ? "secondary" : "default"}>
          {report.verdict === "accept" ? "Accept" : "Changes requested"}
        </Badge></Field>
      </dl>
    </RecordCard>
    <div className="grid gap-3 sm:grid-cols-2">
      <VisualState report={report} title="Before" id={report.beforeEvidenceId} />
      <VisualState report={report} title="After" id={report.afterEvidenceId} />
    </div>
    <RecordCard><Subsection title="Findings">
      <List message="No findings recorded." items={report.findings.map(({ claimId, location, textAlternative }) => ({
        key: claimId, content: <div className="space-y-2">
          <ClaimLink report={report} id={claimId} />
          <dl className="space-y-2"><TextField label="Location" text={location} /><TextField label="Text alternative" text={textAlternative} /></dl>
        </div>,
      }))} />
    </Subsection></RecordCard>
  </div>;
}

export function ReportDetails({ report }: { readonly report: Report }): ReactElement {
  switch (report.type) {
    case "research": return <Section id="details" title="Research details"><Research report={report} /></Section>;
    case "option-choice": return <Section id="details" title="Compare options"><Choice report={report} /></Section>;
    case "review": return <Section id="details" title="Review details"><Review report={report} /></Section>;
    case "status": return <Section id="details" title="Work status"><Status report={report} /></Section>;
    case "visual-review": return <Section id="details" title="Compare versions"><VisualReview report={report} /></Section>;
  }
}

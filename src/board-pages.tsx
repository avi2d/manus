import { reportType, reportUrl, type BoardEntry, type Decision, type Report } from "./board.ts";
import { Markdown, markdownTitle } from "./markdown-view.tsx";
import { Actor, Empty, Field, Link, RecordCard, Section, TextField, page } from "./page-ui.tsx";
import { ReportDetails } from "./report-details.tsx";
import { EvidenceLink, claimId, evidenceId } from "./report-links.tsx";
import { Badge, Card, CardContent, CardHeader } from "./ui.tsx";

function stepOwner({ report }: BoardEntry): Report["nextStepOwner"] {
  return report.type === "status" ? report.waitingOn[0]?.owner ?? report.nextStepOwner : report.nextStepOwner;
}

function waitsForPerson(entry: BoardEntry): boolean {
  return entry.state.kind === "active" && stepOwner(entry)?.kind === "person";
}

function stateLabel(entry: BoardEntry): string {
  switch (entry.state.kind) {
    case "superseded": return "Superseded";
    case "complete": return "Complete";
    case "active": {
      const owner = stepOwner(entry);
      if (owner?.kind === "person") return entry.report.type === "option-choice" ? "Needs your decision" : "Waiting on a person";
      if (owner?.kind === "agent") return "Next with agent";
      return "Work remains";
    }
  }
}

function activeStep({ report }: BoardEntry): string | undefined {
  switch (report.type) {
    case "status": return report.waitingOn[0]?.response ?? report.remainingSteps[0]?.step;
    case "option-choice": return report.question;
    case "research":
    case "review":
    case "visual-review": return undefined;
  }
}

function optionLabel(decision: Decision, id: string): string {
  return decision.options.find((item) => item.optionId === id)?.label ?? id;
}

function RowSummary({ entry }: { readonly entry: BoardEntry }) {
  const { report, state } = entry;
  if (state.kind === "superseded") {
    return <Link href={reportUrl({ reportId: report.reportId, version: state.version })}>Open version {state.version}</Link>;
  }
  if (state.kind === "active") {
    const step = activeStep(entry) ?? stepOwner(entry)?.name;
    return step ? <Markdown text={step} inline /> : null;
  }
  if (entry.decisions.length) return <ul className="space-y-1">
    {entry.decisions.map((decision) => <li key={decision.decisionId}>
      Selected: <Markdown text={optionLabel(decision, decision.selectedOptionId)} inline />
    </li>)}
  </ul>;
  return <Markdown text={report.conclusion} inline />;
}

function StatusBadge({ entry }: { readonly entry: BoardEntry }) {
  const variant = waitsForPerson(entry) ? "default" : entry.state.kind === "active" ? "secondary" : "outline";
  return <Badge className="max-w-full whitespace-normal text-left" variant={variant}>{stateLabel(entry)}</Badge>;
}

function BoardList({ id, title, entries, empty }: {
  readonly id: string; readonly title: string; readonly entries: readonly BoardEntry[]; readonly empty: string;
}) {
  return <section aria-labelledby={id} className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <h2 id={id} className="text-xl font-semibold tracking-tight">{title}</h2>
      <Badge variant="secondary">{entries.length}</Badge>
    </div>
    <Card className="gap-0 py-0">
      {entries.length > 0 ? <ul role="list" className="divide-y">
        {entries.map((entry) => {
          const { report } = entry;
          const href = reportUrl(report);
          return <li key={href} className="grid gap-x-5 gap-y-2 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] sm:px-5">
            <div className="min-w-0 space-y-1">
              <p className="text-xs text-muted-foreground">{reportType(report)} · Version {report.version}</p>
              <h3 className="font-semibold"><Link href={href}><Markdown text={report.subject} inline /></Link></h3>
            </div>
            <div className="min-w-0 space-y-1.5">
              <StatusBadge entry={entry} />
              <div className="text-sm text-muted-foreground"><RowSummary entry={entry} /></div>
            </div>
          </li>;
        })}
      </ul> : <CardContent className="px-4 py-4 sm:px-5"><Empty>{empty}</Empty></CardContent>}
    </Card>
  </section>;
}

export function boardPage(entries: Iterable<BoardEntry>): string {
  const all = [...entries];
  const waiting = all.filter(waitsForPerson);
  const active = all.filter((entry) => entry.state.kind === "active" && !waitsForPerson(entry));
  const inactive = all.filter((entry) => entry.state.kind !== "active");
  return page("Reports", <div className="space-y-8">
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">Local board</p>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Reports</h1>
      <p className="text-muted-foreground">See what needs attention and open a report to check its evidence.</p>
    </div>
    <BoardList id="active" title="Active" entries={[...waiting, ...active]} empty="No reports need action." />
    <BoardList id="inactive" title="Inactive" entries={inactive} empty="No complete or superseded reports." />
  </div>);
}

const claimKinds = { observation: "Observation", inference: "Inference", unknown: "Unknown" } as const;
const checkStatuses = { checked: "Checked", "partially-checked": "Partially checked", "not-checked": "Not checked" } as const;

function Claims({ report }: { readonly report: Report }) {
  if (!report.claims.length) return <Empty>No claims recorded.</Empty>;
  return <ul role="list" className="space-y-3">{report.claims.map((claim) => <li key={claim.claimId}>
    <RecordCard id={claimId(claim.claimId)}>
      <div className="flex flex-wrap gap-1.5">
        <Badge variant="outline">{claimKinds[claim.kind]}</Badge>
        <Badge variant="secondary">{checkStatuses[claim.checkStatus]}</Badge>
      </div>
      <Markdown text={claim.text} />
      {claim.evidenceIds.length ? <ul className="list-disc space-y-1 ps-5 text-sm">
        {claim.evidenceIds.map((id) => <li key={id}><EvidenceLink report={report} id={id} /></li>)}
      </ul> : <Empty>No evidence linked.</Empty>}
    </RecordCard>
  </li>)}</ul>;
}

function EvidenceRecord({ record }: { readonly record: Report["evidence"][number] }) {
  return <RecordCard id={evidenceId(record.evidenceId)}>
    <h3 className="font-semibold"><Markdown text={record.source} inline /></h3>
    <dl className="space-y-3">
      <TextField label="Source" text={record.source} />
      <TextField label="Excerpt" text={record.excerpt} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Version or SHA" text={record.artifactVersion} />
        <Field label="Observed at"><time dateTime={record.observedAt}>{record.observedAt}</time></Field>
      </div>
      <TextField label="Environment" text={record.environment} />
      {record.kind === "run" ? <>
        <TextField label="Input" text={record.input} />
        <TextField label="Command" text={record.command} />
        <TextField label="Source of expectation" text={record.expectation.source} />
        <TextField label="Expected result" text={record.expectation.result} />
        <TextField label="Observed result" text={record.observedResult} />
        <TextField label="Output location" text={record.output} />
      </> : null}
    </dl>
  </RecordCard>;
}

function RecordedDecision({ decision }: { readonly decision: Decision }) {
  return <RecordCard id={`decision-${decision.decisionId}`}>
    <h3 className="font-semibold"><Markdown text={decision.question} inline /></h3>
    <ul className="list-disc space-y-2 ps-5">{decision.options.map((option) => <li key={option.optionId}>
      <p className="font-medium"><Markdown text={option.label} inline /></p>
      <Markdown text={option.result} />
    </li>)}</ul>
    <dl className="space-y-3">
      <Field label="Recommendation">
        <p className="font-medium"><Markdown text={optionLabel(decision, decision.recommendation.optionId)} inline /></p>
        <Markdown text={decision.recommendation.basis} />
      </Field>
      <TextField label="Selected option" text={optionLabel(decision, decision.selectedOptionId)} />
      <Field label="Decided by"><Actor value={decision.decidedBy} /></Field>
      <Field label="Decided at"><time dateTime={decision.decidedAt}>{decision.decidedAt}</time></Field>
      {decision.reason ? <TextField label="Reason for choice" text={decision.reason} /> : null}
    </dl>
  </RecordCard>;
}

function Summary({ report }: { readonly report: Report }) {
  const linkedIds = [...new Set(report.claims.flatMap((claim) => claim.evidenceIds))];
  const keyIds = linkedIds.length ? linkedIds : report.evidence.map((record) => record.evidenceId);
  const firstLimit = report.limits[0];
  return <Card className="min-w-0 gap-4 py-4 sm:py-5">
    <CardHeader className="px-4 sm:px-5">
      <h2 id="conclusion" className="text-lg font-semibold">Conclusion</h2>
      <Markdown text={report.conclusion} />
    </CardHeader>
    <CardContent className="space-y-3 border-t px-4 pt-4 sm:px-5">
      <h3 className="text-sm font-semibold">Key evidence</h3>
      {keyIds.length ? <ul className="list-disc space-y-2 ps-5 text-sm">
        {keyIds.slice(0, 3).map((id) => {
          const record = report.evidence.find((item) => item.evidenceId === id);
          return <li key={id}><EvidenceLink report={report} id={id} />
            {record ? <div className="mt-0.5 text-muted-foreground"><Markdown text={record.excerpt} inline /></div> : null}
          </li>;
        })}
        {keyIds.length > 3 ? <li><Link href="#evidence">All evidence</Link></li> : null}
      </ul> : <Empty>No evidence attached.</Empty>}
      {firstLimit ? <div className="space-y-1 rounded-md bg-muted p-3 text-sm">
        <p className="font-semibold">Limit</p><Markdown text={firstLimit} />
      </div> : null}
    </CardContent>
  </Card>;
}

function NextStep({ entry }: { readonly entry: BoardEntry }) {
  if (entry.state.kind === "superseded") return <RowSummary entry={entry} />;
  if (entry.state.kind === "complete") return <Empty>No next step.</Empty>;
  const owner = stepOwner(entry);
  const step = activeStep(entry);
  return <div className="space-y-2">
    {step ? <Markdown text={step} /> : null}
    {owner ? <p className="text-sm"><Actor value={owner} /></p> : <Empty>No owner recorded.</Empty>}
  </div>;
}

function ReportSidebar({ entry }: { readonly entry: BoardEntry }) {
  return <aside aria-label="Next step" className="min-w-0 self-start lg:sticky lg:top-5 lg:col-start-2 lg:row-span-2 lg:row-start-1">
    <RecordCard id="next-step">
      <h2 className="font-semibold">Next step</h2>
      <NextStep entry={entry} />
      {entry.decisions.length ? <p className="border-t pt-3 text-sm"><Link href="#decisions">Recorded decisions</Link></p> : null}
    </RecordCard>
  </aside>;
}

export function reportPage(entry: BoardEntry): string {
  const { report, decisions } = entry;
  return page(markdownTitle(report.subject), <article className="space-y-7">
    <header className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{reportType(report)}</Badge>
        <span className="text-xs text-muted-foreground">Version {report.version}</span>
        <StatusBadge entry={entry} />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight sm:text-4xl"><Markdown text={report.subject} inline /></h1>
    </header>
    <div className="grid grid-cols-1 items-start gap-x-4 gap-y-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <Summary report={report} />
      <ReportSidebar entry={entry} />
      <div className="min-w-0 space-y-7 lg:col-start-1">
        {decisions.length ? <Section id="decisions" title="Recorded decisions">
          {decisions.map((decision) => <RecordedDecision key={decision.decisionId} decision={decision} />)}
        </Section> : null}
        <ReportDetails report={report} />
        <Section id="claims" title="Claims"><Claims report={report} /></Section>
        <Section id="evidence" title="Evidence">
          {report.evidence.length ? report.evidence.map((record) => <EvidenceRecord key={record.evidenceId} record={record} />)
            : <Empty>No evidence attached.</Empty>}
        </Section>
        <Section id="limits" title="Limits">
          {report.limits.length ? <ul className="list-disc space-y-2 ps-5">
            {report.limits.map((limit, index) => <li key={index}><Markdown text={limit} /></li>)}
          </ul> : <Empty>No limits recorded.</Empty>}
        </Section>
        <Section id="context" title="About this report">
          <RecordCard><dl className="space-y-3">
            <Field label="Author"><Actor value={report.author} /></Field>
            <TextField label="Scope" text={report.scope} />
          </dl></RecordCard>
        </Section>
      </div>
    </div>
  </article>);
}

export function missingPage(): string {
  return page("Report not found", <div className="space-y-2">
    <h1 className="text-2xl font-semibold tracking-tight">Report not found</h1>
    <p>Check the URL or <Link href="/">open the report board</Link>.</p>
  </div>);
}

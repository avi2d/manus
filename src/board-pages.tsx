import { reportType, reportUrl, type BoardEntry, type Decision, type Report } from "./board.ts";
import { Markdown, markdownTitle } from "./markdown-view.tsx";
import { Actor, Disclosure, Empty, Field, Link, RecordCard, TextField, page } from "./page-ui.tsx";
import { ReportDetails } from "./report-details.tsx";
import { ClaimSection } from "./report-claims.tsx";
import { Decisions } from "./report-decisions.tsx";
import { EvidenceSection } from "./report-evidence.tsx";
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
      return "Active";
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
    const step = activeStep(entry) ?? (waitsForPerson(entry) ? stepOwner(entry)?.name : undefined);
    return step && step !== report.subject && step !== stateLabel(entry) ? <Markdown text={step} inline /> : null;
  }
  if (entry.decisions.length) return <ul className="space-y-1">
    {entry.decisions.map((decision) => <li key={decision.decisionId}>
      Selected: <Markdown text={optionLabel(decision, decision.selectedOptionId)} inline />
    </li>)}
  </ul>;
  return <Markdown text={report.conclusion} inline />;
}

function StatusBadge({ entry }: { readonly entry: BoardEntry }) {
  const attention = waitsForPerson(entry);
  const indicator = attention ? "bg-amber-500" : entry.state.kind === "complete" ? "bg-emerald-500" : null;
  return <Badge className={attention ? "border-amber-500/60 text-foreground" : "text-muted-foreground"} variant="outline">
    {indicator ? <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${indicator}`} /> : null}
    {stateLabel(entry)}
  </Badge>;
}

function ReportLabel({ entry }: { readonly entry: BoardEntry }) {
  const { report, hasOtherRevisions } = entry;
  return <p className="text-sm text-muted-foreground">
    {reportType(report)}{hasOtherRevisions ? ` · Version ${report.version}` : null}
  </p>;
}

function BoardList({ id, title, entries, empty }: {
  readonly id: string; readonly title: string; readonly entries: readonly BoardEntry[]; readonly empty: string;
}) {
  return <section aria-labelledby={id} className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <h2 id={id} className="text-xl font-semibold tracking-tight">{title}</h2>
      <span className="text-sm text-muted-foreground">{entries.length}</span>
    </div>
    <Card className="gap-0 py-0">
      {entries.length > 0 ? <ul role="list" className="divide-y">
        {entries.map((entry) => {
          const { report } = entry;
          const href = reportUrl(report);
          return <li key={href} className="grid gap-x-5 gap-y-2 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] sm:px-5">
            <div className="min-w-0 space-y-1">
              <ReportLabel entry={entry} />
              <h3 className="font-semibold"><Link href={href}><Markdown text={report.subject} inline /></Link></h3>
            </div>
            <div className="min-w-0 space-y-1.5">
              {entry.state.kind !== "active" || waitsForPerson(entry) ? <StatusBadge entry={entry} /> : null}
              <div className={waitsForPerson(entry) ? "font-medium" : "text-sm text-muted-foreground"}><RowSummary entry={entry} /></div>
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
    <h1 className="text-3xl font-semibold tracking-tight">Reports</h1>
    <BoardList id="active" title="Active" entries={[...waiting, ...active]} empty="No reports need action." />
    <BoardList id="inactive" title="Inactive" entries={inactive} empty="No complete or superseded reports." />
  </div>);
}

function Summary({ report }: { readonly report: Report }) {
  return <Card className="min-w-0 gap-3 py-4">
    <CardHeader className="px-4 sm:px-5">
      <h2 id="conclusion" className="sr-only">Conclusion</h2>
      <Markdown text={report.conclusion} />
    </CardHeader>
    {report.limits.length ? <CardContent className="space-y-1 px-4 text-sm text-muted-foreground sm:px-5">
      {report.limits.length === 1 ? <Markdown text={report.limits[0] ?? ""} />
        : <ul className="list-disc space-y-1 ps-5">
          {report.limits.map((limit, index) => <li key={index}><Markdown text={limit} /></li>)}
        </ul>}
    </CardContent> : null}
  </Card>;
}

function ReportSidebar({ entry }: { readonly entry: BoardEntry }) {
  const { report } = entry;
  const owner = stepOwner(entry);
  const step = activeStep(entry);
  const heading = report.type === "option-choice" ? "Question" : owner?.kind === "person" ? "Waiting on" : "Next owner";
  return <aside aria-labelledby="next-step-label" className="min-w-0 self-start lg:sticky lg:top-5 lg:col-start-2 lg:row-span-2 lg:row-start-1">
    <RecordCard id="next-step">
      <h2 id="next-step-label" className={step ? "sr-only" : "text-base font-semibold"}>{heading}</h2>
      {step && step !== report.subject ? <div className="font-medium"><Markdown text={step} /></div> : null}
      {owner ? <div className={step ? "text-sm text-muted-foreground" : ""}><Markdown text={owner.name} /></div> : null}
    </RecordCard>
  </aside>;
}

function ReportSections({ entry, showChoiceQuestion }: {
  readonly entry: BoardEntry; readonly showChoiceQuestion: boolean;
}) {
  const { report, decisions, state } = entry;
  const isChoice = report.type === "option-choice";
  const details = <ReportDetails report={report} active={state.kind === "active"} showChoiceQuestion={showChoiceQuestion} />;
  return <>
    {isChoice ? details : null}
    <EvidenceSection report={report} />
    <Decisions decisions={decisions} report={report} />
    {!isChoice ? details : null}
    <ClaimSection report={report} />
  </>;
}

export function reportPage(entry: BoardEntry): string {
  const { report, state } = entry;
  const active = state.kind === "active";
  const showSidebar = active && report.type !== "status" && (stepOwner(entry) !== null || activeStep(entry) !== undefined);
  const sameAuthor = showSidebar && report.author.name === stepOwner(entry)?.name && report.author.kind === stepOwner(entry)?.kind;
  return page(markdownTitle(report.subject), <article className="mx-auto max-w-5xl space-y-5 sm:space-y-6">
    <header className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <ReportLabel entry={entry} />
        {!active || (report.type === "option-choice" && waitsForPerson(entry)) ? <StatusBadge entry={entry} /> : null}
        {report.type === "visual-review" ? <Badge variant="outline"
          className={report.verdict === "accept" ? "text-muted-foreground" : "border-amber-500/60 text-foreground"}>
          {report.verdict === "accept" ? "Accepted" : "Changes needed"}
        </Badge> : null}
      </div>
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl"><Markdown text={report.subject} inline /></h1>
      {state.kind === "superseded" ? <RowSummary entry={entry} /> : null}
    </header>
    <div className={showSidebar
      ? "grid grid-cols-1 items-start gap-x-4 gap-y-4 sm:gap-y-6 lg:grid-cols-[minmax(0,1fr)_16rem]"
      : "w-full max-w-3xl space-y-6"}>
      <Summary report={report} />
      {showSidebar ? <ReportSidebar entry={entry} /> : null}
      <div className="min-w-0 space-y-6 lg:col-start-1">
        <ReportSections entry={entry} showChoiceQuestion={!showSidebar} />
        <Disclosure label="Report details" id="context">
          <dl className="space-y-3">
            <Field label="Author">{sameAuthor ? <Link href="#next-step">Same as next owner</Link> : <Actor value={report.author} />}</Field>
            <TextField label="Scope" text={report.scope} />
            <Field label="File format">{report.schemaVersion}</Field>
          </dl>
        </Disclosure>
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

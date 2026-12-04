import type { ReactNode } from "react";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import { Card, CardContent, CardHeader } from "./components/ui/card.tsx";
import type { reportOutline } from "./report-outline.ts";
import { reportType, reportUrl, type BoardEntry, type Decision, type Report } from "./board.ts";
import { BriefBody, BriefOpening, BriefQuestions, openingBodyDiagram } from "./brief-view.tsx";
import type { DiagramAssets } from "./diagram-view.tsx";
import { Markdown, markdownTitle } from "./markdown-view.tsx";
import { Actor, Disclosure, Empty, Field, Link, RecordCard, Section, TextField, page } from "./page-ui.tsx";
import { NotesSection, type DraftFormValues } from "./notes-view.tsx";
import type { NotesForRevision } from "./notes.ts";
import { Diagrams, ReportConstraints, ReportDetails, ReportFacts, StatusReplies } from "./report-details.tsx";
import { ClaimSection } from "./report-claims.tsx";
import { Decisions } from "./report-decisions.tsx";
import { EvidenceSection } from "./report-evidence.tsx";

function stepOwner({ report }: BoardEntry): Report["author"] | null {
  if (report.type === "brief") return report.nextStep?.owner ?? null;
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
    case "brief": return report.nextStep?.action;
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
  return <Badge variant={waitsForPerson(entry) ? "secondary" : "outline"}>{stateLabel(entry)}</Badge>;
}

function ReportLabel({ entry }: { readonly entry: BoardEntry }) {
  const { report, hasOtherRevisions } = entry;
  return <p className="text-sm text-muted-foreground">
    {reportType(report)}{hasOtherRevisions ? ` · Version ${report.version}` : null}
  </p>;
}

const reportInstantFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// The board renders on the server with scripts banned, so each row keeps the UTC instant.
function ReportInstant({ reportedAt }: { readonly reportedAt: string }) {
  return <time dateTime={reportedAt}>{`${reportInstantFormat.format(new Date(reportedAt))} UTC`}</time>;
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
              {report.reportedAt === undefined ? null
                : <p className="text-sm text-muted-foreground"><ReportInstant reportedAt={report.reportedAt} /></p>}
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

function BriefJumps({ entry }: { readonly entry: BoardEntry }) {
  const { report, decisions } = entry;
  if (report.type !== "brief") return null;
  const links = [
    ...(report.evidence.length ? [{ href: "#evidence", label: "Evidence" }] : []),
    ...(report.questions.length ? [{ href: "#questions", label: "Questions" }] : []),
    ...(decisions.length ? [{ href: "#decisions", label: "Recorded decisions" }] : []),
  ];
  if (!links.length) return null;
  return <nav aria-label="Report sections" className="brief-jumps flex flex-wrap gap-x-4 gap-y-1 text-sm">
    {links.map(({ href, label }) => <Link key={href} href={href}>{label}</Link>)}
  </nav>;
}

function Summary({ entry }: { readonly entry: BoardEntry }) {
  const { report } = entry;
  return <Card className="min-w-0 gap-0 border-0 bg-muted/50 py-3 shadow-none">
    <CardContent className="space-y-2 px-4">
      <h3 id="conclusion" className="sr-only">Conclusion</h3>
      <Markdown text={report.conclusion} />
      <BriefJumps entry={entry} />
    </CardContent>
  </Card>;
}

function ReportLimits({ limits }: { readonly limits: Report["limits"] }) {
  return limits.length === 1 ? <Markdown text={limits[0] ?? ""} />
    : <ul className="list-disc space-y-1 ps-5">
      {limits.map((limit, index) => <li key={index}><Markdown text={limit} /></li>)}
    </ul>;
}

function sidebarHeading(entry: BoardEntry): string {
  if (entry.report.type === "brief") return "Next step";
  if (entry.report.type === "option-choice") return "Question";
  return stepOwner(entry)?.kind === "person" ? "Waiting on" : "Next owner";
}

function ReportSidebar({ entry }: { readonly entry: BoardEntry }) {
  const { report } = entry;
  const owner = stepOwner(entry);
  const step = activeStep(entry);
  const heading = sidebarHeading(entry);
  const isBrief = report.type === "brief";
  return <aside aria-labelledby="next-step-label" className="min-w-0">
    <RecordCard id="next-step">
      <h3 id="next-step-label" className={step && !isBrief ? "sr-only" : "text-base font-semibold"}>{heading}</h3>
      {step && (isBrief || step !== report.subject) ? <div className="font-medium"><Markdown text={step} /></div> : null}
      {isBrief && !step ? <Empty>No next step recorded.</Empty> : null}
      {owner ? <div className={step ? "text-sm text-muted-foreground" : ""}><Markdown text={owner.name} /></div> : null}
    </RecordCard>
  </aside>;
}

function DecisionRequest({ entry, view, showQuestion }: {
  readonly entry: BoardEntry; readonly view?: ReportView | undefined; readonly showQuestion: boolean;
}) {
  const { report, state } = entry;
  if (report.type === "option-choice") return <ReportDetails report={report} showChoiceQuestion={showQuestion} />;
  if (report.type !== "brief") return null;
  return <BriefQuestions questions={report.questions} revision={view?.controls && state.kind === "active" ? report : undefined}
    sent={view?.notes?.sent}
    failure={view?.draftForm?.fromQuestion ? { values: view.draftForm, message: view.message } : undefined} />;
}

function hasSidebar(entry: BoardEntry): boolean {
  if (entry.state.kind === "superseded") return false;
  if (entry.report.type === "brief") return entry.state.kind === "active" || entry.report.nextStep === null;
  return entry.state.kind === "active" && entry.report.type !== "status" &&
    (stepOwner(entry) !== null || activeStep(entry) !== undefined);
}

export type ReportView = {
  readonly notes?: NotesForRevision | undefined;
  readonly controls?: boolean | undefined;
  readonly message?: string | undefined;
  readonly draftForm?: DraftFormValues | undefined;
};

function RevisionNotes({ report, view }: { readonly report: Report; readonly view: ReportView | undefined }) {
  if (!view?.notes) return null;
  const questionError = view.draftForm?.fromQuestion;
  return <NotesSection report={report}
    notes={view.notes} controls={view.controls ?? false} message={questionError ? undefined : view.message}
    draftForm={questionError ? undefined : view.draftForm} />;
}

function OutlineSection({ report, title, children }: {
  readonly report: Report; readonly title: keyof typeof reportOutline; readonly children?: ReactNode;
}) {
  return <section aria-label={title}>
    <Card className="min-w-0 gap-2 py-4 sm:py-6">
      <CardHeader className="px-4 sm:px-6">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      </CardHeader>
      <CardContent className="space-y-4 px-4 sm:px-6">
        <Markdown text={report[title]} />
        {children ? <div className="space-y-4">{children}</div> : null}
      </CardContent>
    </Card>
  </section>;
}

function ReportHeader({ entry }: { readonly entry: BoardEntry }) {
  const { report, state } = entry;
  return <header className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <ReportLabel entry={entry} />
      {state.kind !== "active" || (report.type === "option-choice" && waitsForPerson(entry)) ? <StatusBadge entry={entry} /> : null}
      {report.type === "visual-review" ? <Badge variant={report.verdict === "accept" ? "outline" : "destructive"}>
        {report.verdict === "accept" ? "Accepted" : "Changes needed"}
      </Badge> : null}
    </div>
    <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl"><Markdown text={report.subject} inline /></h1>
    {state.kind === "superseded" ? <RowSummary entry={entry} /> : null}
  </header>;
}

function alreadyDone(
  report: Report, assets: DiagramAssets | undefined, openingDiagram: ReturnType<typeof openingBodyDiagram>,
): ReactNode {
  if (report.type === "brief") return <BriefBody report={report} assets={assets} openingDiagram={openingDiagram} />;
  return report.type === "research" || report.type === "review" ? <ReportDetails report={report} showChoiceQuestion={false} /> : null;
}

function ReportAbout({ entry }: { readonly entry: BoardEntry }) {
  const { report } = entry;
  const owner = stepOwner(entry);
  const sameAuthor = hasSidebar(entry) && report.author.name === owner?.name && report.author.kind === owner.kind;
  return <Disclosure label="Report details" id="context">
    <dl className="space-y-3">
      <Field label="Author">{sameAuthor ? <Link href="#next-step">Same as next owner</Link> : <Actor value={report.author} />}</Field>
      <TextField label="Scope" text={report.scope} />
      <Field label="File format">{report.schemaVersion}</Field>
    </dl>
  </Disclosure>;
}

export function reportPage(entry: BoardEntry, assets?: DiagramAssets, view?: ReportView): string {
  const { report } = entry;
  const active = entry.state.kind === "active";
  const showSidebar = hasSidebar(entry);
  const openingDiagram = report.type === "brief" ? openingBodyDiagram(report) : undefined;
  return page(markdownTitle(report.subject), <article className="mx-auto max-w-3xl space-y-5 sm:space-y-6">
    <ReportHeader entry={entry} />
    {report.type === "brief" ? <BriefOpening report={report} assets={assets} openingDiagram={openingDiagram} /> : null}
    <div className="space-y-4">
      <OutlineSection report={report} title="Goal and expected result" />
      <OutlineSection report={report} title="Current situation and facts">
        {report.type !== "brief" ? <Diagrams report={report} assets={assets} /> : null}
        <Summary entry={entry} />
        {report.type !== "brief" ? <ReportFacts report={report} /> : null}
      </OutlineSection>
      <OutlineSection report={report} title="Already done">
        {alreadyDone(report, assets, openingDiagram)}
      </OutlineSection>
      <OutlineSection report={report} title="Constraints and inputs">
        {report.limits.length ? <Section id="limits" title="Limits" level={3}><ReportLimits limits={report.limits} /></Section> : null}
        {report.type !== "brief" ? <ReportConstraints report={report} /> : null}
      </OutlineSection>
      <OutlineSection report={report} title="Clear ask">
        {report.type === "status" ? <StatusReplies report={report} active={active} /> : null}
        {showSidebar ? <ReportSidebar entry={entry} /> : null}
        <DecisionRequest entry={entry} showQuestion={!showSidebar} view={view} />
        <Decisions decisions={entry.decisions} report={report} />
      </OutlineSection>
      <div className="space-y-4">
        <EvidenceSection report={report} />
        <ClaimSection report={report} />
        <RevisionNotes report={report} view={view} />
        <ReportAbout entry={entry} />
      </div>
    </div>
  </article>);
}

export function missingPage(): string {
  return page("Report not found", <Card className="max-w-md gap-4">
    <CardHeader>
      <h1 className="text-2xl font-semibold tracking-tight">Report not found</h1>
      <p className="text-sm text-muted-foreground">Check the URL or return to the report board.</p>
    </CardHeader>
    <CardContent>
      <Button asChild><a href="/">Open report board</a></Button>
    </CardContent>
  </Card>);
}

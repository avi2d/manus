import type { ReactElement } from "react";
import type { Report } from "./board.ts";
import { Markdown } from "./markdown-view.tsx";
import { Disclosure, Empty, Field, RecordCard, Subsection, TextField } from "./page-ui.tsx";
import { ClaimSection } from "./report-claims.tsx";
import { reportChecks } from "./report-details.tsx";
import { evidenceId, evidenceLabel } from "./report-links.tsx";

type Evidence = Report["evidence"][number];

function Result({ record }: { readonly record: Evidence }) {
  if (record.kind === "artifact") return <Markdown text={record.excerpt} />;

  const { observedResult, expectation } = record;
  const sameResult = observedResult === expectation.result;
  return <dl className="space-y-3">
    {sameResult ? <TextField label="Expected and observed" text={observedResult} /> : <>
      <TextField label="Expected" text={expectation.result} />
      <TextField label="Observed" text={observedResult} />
    </>}
  </dl>;
}

function EvidenceCard({ record, report }: { readonly record: Evidence; readonly report: Report }) {
  return <RecordCard id={evidenceId(record.evidenceId)}>
    <div className="space-y-1">
      <h3 className="text-sm font-medium text-muted-foreground">{evidenceLabel(report, record.evidenceId)}</h3>
      <Markdown text={record.source} />
    </div>
    <Result record={record} />
    <Disclosure label="Technical details">
      <dl className="space-y-3">
        <TextField label="Version or SHA" text={record.artifactVersion} />
        <Field label="Observed at"><time dateTime={record.observedAt}>{record.observedAt}</time></Field>
        <TextField label="Environment" text={record.environment} />
        {record.kind === "run" ? <>
          {record.excerpt !== record.observedResult && record.excerpt !== record.expectation.result
            ? <TextField label="Excerpt" text={record.excerpt} /> : null}
          <TextField label="Input" text={record.input} />
          <TextField label="Command" text={record.command} />
          <TextField label="Source of expectation" text={record.expectation.source} />
          <TextField label="Output" text={record.output} />
        </> : null}
      </dl>
    </Disclosure>
  </RecordCard>;
}

export const evidenceSectionTitle = "Evidence and checks";

export function EvidenceSection({ report }: { readonly report: Report }): ReactElement {
  const ordered = report.type === "visual-review"
    ? [report.beforeEvidenceId, report.afterEvidenceId, ...report.evidence
      .map(({ evidenceId: id }) => id)
      .filter((id) => id !== report.beforeEvidenceId && id !== report.afterEvidenceId)]
    : report.evidence.map(({ evidenceId: id }) => id);
  const { checks = [] } = report;
  const typedChecks = report.type === "brief" ? null : reportChecks(report);
  return <Disclosure label={evidenceSectionTitle} contentId="evidence" sectionHeading>
    {ordered.map((id) => {
      const record = report.evidence.find((item) => item.evidenceId === id);
      return record ? <EvidenceCard key={id} record={record} report={report} /> : null;
    })}
    {checks.length ? <RecordCard><Subsection title="Verification steps">
      <ol className="list-decimal space-y-3 ps-5">
        {checks.map((check, index) => <li key={index}><Markdown text={check} /></li>)}
      </ol>
    </Subsection></RecordCard> : null}
    {typedChecks}
    <ClaimSection report={report} />
    {!ordered.length && !checks.length && !report.claims.length && !typedChecks
      ? <Empty>No evidence or checks recorded.</Empty> : null}
  </Disclosure>;
}

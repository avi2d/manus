import type { ReactElement } from "react";
import type { Report } from "./board.ts";
import { Markdown } from "./markdown-view.tsx";
import { Field, Link, RecordCard, Section, TextField } from "./page-ui.tsx";
import { claimId, EvidenceLink } from "./report-links.tsx";

const kindLabel = { observation: "Observation", inference: "Inference", unknown: "Unknown" } as const;
const checkLabel = { checked: "Checked", "partially-checked": "Partially checked", "not-checked": "Unchecked" } as const;

type Claim = Report["claims"][number];

function claimRoles(report: Report, id: string): string[] {
  if (report.type === "research") return [
    ...(report.findingClaimIds.includes(id) ? ["Finding"] : []),
    ...(report.negativeResultClaimIds.includes(id) ? ["Negative result"] : []),
  ];
  if (report.type === "status" && report.changeClaimIds.includes(id)) return ["Change"];
  return [];
}

function claimCheckLabel(claim: Claim): string | undefined {
  if (claim.checkStatus === "checked" && claim.kind !== "unknown") return;
  if (claim.checkStatus === "not-checked" && claim.kind === "unknown") return;
  return checkLabel[claim.checkStatus];
}

function evidenceStatesClaim(report: Report, claim: Claim): boolean {
  return report.evidence.some((record) => claim.evidenceIds.includes(record.evidenceId) &&
    (record.kind === "artifact" ? record.excerpt : record.observedResult) === claim.text);
}

function ClaimCard({ report, claim }: { readonly report: Report; readonly claim: Claim }) {
  const label = [...claimRoles(report, claim.claimId), kindLabel[claim.kind], claimCheckLabel(claim)].filter(Boolean).join(" · ");
  const finding = report.type === "visual-review" ? report.findings.find((item) => item.claimId === claim.claimId) : undefined;
  return <RecordCard id={claimId(claim.claimId)}>
    <p className="text-sm text-muted-foreground">{label}</p>
    {claim.text === report.conclusion ? <p><Link href="#conclusion">See conclusion</Link></p>
      : !evidenceStatesClaim(report, claim) ? <Markdown text={claim.text} /> : null}
    {finding ? <dl className="space-y-2">
      <TextField label="Location" text={finding.location} />
      {finding.textAlternative !== claim.text ? <Field label="Text alternative"><Markdown text={finding.textAlternative} /></Field> : null}
    </dl> : null}
    {claim.evidenceIds.length ? <ul role="list" className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
      {claim.evidenceIds.map((id) => <li key={id}><EvidenceLink report={report} id={id} /></li>)}
    </ul> : null}
  </RecordCard>;
}

export function ClaimSection({ report }: { readonly report: Report }): ReactElement | null {
  if (!report.claims.length) return null;
  const title = report.type === "research" || report.type === "visual-review" ? "Findings" : "Claims";
  return <Section id="claims" title={title}>
    {report.claims.map((claim) => <ClaimCard key={claim.claimId} report={report} claim={claim} />)}
  </Section>;
}

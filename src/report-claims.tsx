import type { ReactElement } from "react";
import type { Report } from "./board.ts";
import { Markdown } from "./markdown-view.tsx";
import { Field, RecordCard, Section, TextField } from "./page-ui.tsx";
import { claimId, claimStatement, EvidenceLink, StatementLink } from "./report-links.tsx";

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

function ClaimCard({ report, claim }: { readonly report: Report; readonly claim: Claim }) {
  const label = [...claimRoles(report, claim.claimId), kindLabel[claim.kind], claimCheckLabel(claim)].filter(Boolean).join(" · ");
  const finding = report.type === "visual-review" ? report.findings.find((item) => item.claimId === claim.claimId) : undefined;
  const statement = claimStatement(report, claim);
  const otherEvidenceIds = claim.evidenceIds.filter((id) => statement?.place !== "evidence" || id !== statement.evidenceId);
  return <RecordCard id={claimId(claim.claimId)}>
    <p className="text-sm text-muted-foreground">{label}</p>
    {statement ? <p><StatementLink report={report} statement={statement} /></p> : <Markdown text={claim.text} />}
    {finding ? <dl className="space-y-2">
      <TextField label="Location" text={finding.location} />
      {finding.textAlternative !== claim.text ? <Field label="Text alternative"><Markdown text={finding.textAlternative} /></Field> : null}
    </dl> : null}
    {otherEvidenceIds.length ? <ul role="list" className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
      {otherEvidenceIds.map((id) => <li key={id}><EvidenceLink report={report} id={id} /></li>)}
    </ul> : null}
  </RecordCard>;
}

const plurals = new Intl.PluralRules("en");

function ResultClaim({ claim }: { readonly claim: Claim }) {
  const label = [claim.kind === "unknown" ? "Unknown" : undefined, claimCheckLabel(claim)].filter(Boolean).join(" · ");
  return <li className="space-y-1">
    {label ? <p className="text-sm text-muted-foreground">{label}</p> : null}
    <Markdown text={claim.text} />
  </li>;
}

function claimAlreadyShown(report: Report, claim: Claim): boolean {
  if (claim.text === report.conclusion) return true;
  return report.type === "option-choice" && claim.text === report.recommendation.basis &&
    claimStatement(report, claim)?.place === "evidence";
}

function CheckNames({ checks, outcome }: {
  readonly checks: readonly { readonly name: string }[];
  readonly outcome: "failed" | "not run";
}): ReactElement | null {
  return checks.length ? <p>{checks.length} {plurals.select(checks.length) === "one" ? "check" : "checks"} {outcome}: {checks.map((check, index) =>
    <span key={index}>{index ? ", " : ""}<Markdown text={check.name} inline /></span>)}</p> : null;
}

export function ReportResults({ report }: { readonly report: Report }): ReactElement | null {
  const claims = report.claims.filter((claim) => !claimAlreadyShown(report, claim));
  const shown = report.claims.filter((claim) => claimAlreadyShown(report, claim));
  const unchecked = shown.filter((claim) => claim.checkStatus === "not-checked").length;
  const failed = report.type === "review" ? report.requiredChecks.filter((check) => check.status === "failed") : [];
  const notRun = report.type === "review" ? report.requiredChecks.filter((check) => check.status === "not-run") : [];
  const partial = shown.filter((claim) => claim.checkStatus === "partially-checked").length;
  if (!claims.length && !failed.length && !notRun.length && !partial && !unchecked) return null;
  return <div className="space-y-3">
    {claims.length ? <ul className="list-disc space-y-2 ps-5">
      {claims.map((claim) => <ResultClaim key={claim.claimId} claim={claim} />)}
    </ul> : null}
    <CheckNames checks={failed} outcome="failed" />
    <CheckNames checks={notRun} outcome="not run" />
    {partial ? <p>{partial} {plurals.select(partial) === "one" ? "claim partially checked" : "claims partially checked"}.</p> : null}
    {unchecked ? <p>{unchecked} {plurals.select(unchecked) === "one" ? "claim not checked" : "claims not checked"}.</p> : null}
  </div>;
}

export function ClaimSection({ report }: { readonly report: Report }): ReactElement | null {
  if (!report.claims.length) return null;
  const title = report.type === "research" || report.type === "visual-review" ? "Findings" : "Claims";
  return <Section id="claims" title={title}>
    {report.claims.map((claim) => <ClaimCard key={claim.claimId} report={report} claim={claim} />)}
  </Section>;
}

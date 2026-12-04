import type { ReactElement } from "react";
import type { Report } from "./board.ts";
import { Link } from "./page-ui.tsx";

export function claimId(id: string): string {
  return `claim-${id}`;
}

export function evidenceId(id: string): string {
  return `evidence-${id}`;
}

export function optionAnchor(id: string): string {
  return `option-${id}`;
}

export function evidenceLabel(report: Report, id: string): string {
  if (report.type === "visual-review") {
    if (id === report.beforeEvidenceId) return "Before";
    if (id === report.afterEvidenceId) return "After";
  }
  const index = report.evidence.findIndex((record) => record.evidenceId === id);
  return index < 0 ? id : `Evidence ${index + 1}`;
}

type Claim = Report["claims"][number];

export type Statement = { readonly place: "conclusion" } | { readonly place: "evidence"; readonly evidenceId: string };

export function claimStatement(report: Report, claim: Claim): Statement | undefined {
  if (claim.text === report.conclusion) return { place: "conclusion" };
  const stating = claim.evidenceIds.find((id) => report.evidence.some((record) => record.evidenceId === id &&
    (record.kind === "artifact" ? record.excerpt : record.observedResult) === claim.text));
  return stating === undefined ? undefined : { place: "evidence", evidenceId: stating };
}

export function StatementLink({ report, statement }: { readonly report: Report; readonly statement: Statement }): ReactElement {
  return statement.place === "conclusion" ? <Link href="#conclusion">See conclusion</Link>
    : <Link href={`#${evidenceId(statement.evidenceId)}`}>{`See ${evidenceLabel(report, statement.evidenceId)}`}</Link>;
}

export function EvidenceMarker({ report, id }: { readonly report: Report; readonly id: string }): ReactElement {
  const number = report.evidence.findIndex((record) => record.evidenceId === id) + 1;
  const label = evidenceLabel(report, id);
  return <sup className="ms-1">
    <a href={`#${evidenceId(id)}`} aria-label={label}
      className="text-link px-1 tabular-nums">[{number}]</a>
  </sup>;
}

export function EvidenceLink({ report, id }: { readonly report: Report; readonly id: string }): ReactElement {
  return <Link href={`#${evidenceId(id)}`}>{evidenceLabel(report, id)}</Link>;
}

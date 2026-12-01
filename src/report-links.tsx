import type { ReactElement } from "react";
import type { Report } from "./board.ts";
import { Markdown } from "./markdown-view.tsx";
import { Link } from "./page-ui.tsx";

export function claimId(id: string): string {
  return `claim-${id}`;
}

export function evidenceId(id: string): string {
  return `evidence-${id}`;
}

export function ClaimLink({ report, id }: { readonly report: Pick<Report, "claims">; readonly id: string }): ReactElement {
  const claim = report.claims.find((item) => item.claimId === id);
  return <Link href={`#${claimId(id)}`}>{claim ? <Markdown text={claim.text} inline /> : id}</Link>;
}

export function EvidenceLink({ report, id }: { readonly report: Pick<Report, "evidence">; readonly id: string }): ReactElement {
  const record = report.evidence.find((item) => item.evidenceId === id);
  return <Link href={`#${evidenceId(id)}`}>{record ? <Markdown text={record.source} inline /> : id}</Link>;
}

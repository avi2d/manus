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

export function EvidenceLink({ report, id }: { readonly report: Report; readonly id: string }): ReactElement {
  return <Link href={`#${evidenceId(id)}`}>{evidenceLabel(report, id)}</Link>;
}

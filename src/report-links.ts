import type { Report } from "./board.ts";
import { escapeHtml, markdownLabel } from "./markdown-html.ts";
import { link } from "./page-html.ts";

export function claimId(id: string): string {
  return `claim-${id}`;
}

export function evidenceId(id: string): string {
  return `evidence-${id}`;
}

export function claimLink(report: Pick<Report, "claims">, id: string): string {
  const claim = report.claims.find((item) => item.claimId === id);
  return link(`#${claimId(id)}`, claim ? markdownLabel(claim.text) : escapeHtml(id));
}

export function evidenceLink(report: Pick<Report, "evidence">, id: string): string {
  const record = report.evidence.find((item) => item.evidenceId === id);
  return link(`#${evidenceId(id)}`, record ? markdownLabel(record.source) : escapeHtml(id));
}

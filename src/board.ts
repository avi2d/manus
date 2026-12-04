import type { Brief } from "./brief.ts";
import type { decodeDocumentJson } from "./schema.ts";
import { Effect, Schema } from "effect";

type LegacyDocument = Effect.Success<ReturnType<typeof decodeDocumentJson>>;
export type Decision = Extract<LegacyDocument, { type: "decision" }>;
export type LegacyReport = Exclude<LegacyDocument, Decision>;
export type Report = LegacyReport | Brief;
type Document = Report | Decision;

export type BoardEntry = {
  readonly report: Report;
  readonly hasOtherRevisions: boolean;
  readonly decisions: readonly Decision[];
  readonly state: { readonly kind: "active" | "complete" } | { readonly kind: "superseded"; readonly version: number };
};

const reportTypes = {
  brief: "Brief",
  research: "Research",
  "option-choice": "Option choice",
  review: "Change review",
  status: "Status",
  "visual-review": "Visual review",
} satisfies Record<Report["type"], string>;

export function reportType(report: Report): string {
  return reportTypes[report.type];
}

export function reportUrl({ reportId, version }: Pick<Report, "reportId" | "version">): string {
  return `/reports/${reportId}/${version}`;
}

class DuplicateDocument extends Schema.TaggedError<DuplicateDocument>()("DuplicateDocument", {
  message: Schema.String,
}) {}

class MissingReportRevision extends Schema.TaggedError<MissingReportRevision>()("MissingReportRevision", {
  message: Schema.String,
}) {}

function stateOf(report: Report, latest: number, decisions: readonly Decision[]): BoardEntry["state"] {
  if (latest > report.version) return { kind: "superseded", version: latest };
  const owner = report.type === "brief" ? report.nextStep?.owner ?? null : report.nextStepOwner;
  const waitsForDecision = report.type === "option-choice" || owner?.kind === "person";
  if (waitsForDecision && decisions.length > 0) return { kind: "complete" };
  const active = owner !== null || report.type === "option-choice" ||
    (report.type === "brief" && report.questions.length > 0) ||
    (report.type === "status" && (report.remainingSteps.length > 0 || report.waitingOn.length > 0));
  return { kind: active ? "active" : "complete" };
}

const checkDecisionRevisions = Effect.fnUntraced(function*(
  reports: ReadonlyMap<string, Report>,
  decisions: ReadonlyMap<string, readonly Decision[]>,
) {
  for (const [url, linked] of decisions) {
    if (reports.has(url)) continue;
    return yield* new MissingReportRevision({
      message: `Decision ${linked.map((decision) => decision.decisionId).join(", ")} refers to missing report revision ${url}`,
    });
  }
});

export const makeBoard = Effect.fnUntraced(function*(documents: readonly Document[]) {
  const reports = new Map<string, Report>();
  const revisions = new Map<string, { latest: number; count: number }>();
  const decisions = new Map<string, Decision[]>();
  const decisionIds = new Set<string>();
  for (const document of documents) {
    if (document.type === "decision") {
      if (decisionIds.has(document.decisionId)) {
        return yield* new DuplicateDocument({ message: `Repeated decision ID: ${document.decisionId}` });
      }
      decisionIds.add(document.decisionId);
      const url = reportUrl(document.report);
      const linked = decisions.get(url) ?? [];
      linked.push(document);
      decisions.set(url, linked);
    } else {
      const url = reportUrl(document);
      if (reports.has(url)) {
        return yield* new DuplicateDocument({ message: `Repeated report revision: ${url}` });
      }
      reports.set(url, document);
      const group = revisions.get(document.reportId);
      revisions.set(document.reportId, {
        latest: Math.max(group?.latest ?? 0, document.version),
        count: (group?.count ?? 0) + 1,
      });
    }
  }

  yield* checkDecisionRevisions(reports, decisions);

  const board = new Map<string, BoardEntry>();
  for (const [url, report] of reports) {
    const group = revisions.get(report.reportId);
    const linked = decisions.get(url) ?? [];
    board.set(url, {
      report,
      hasOtherRevisions: (group?.count ?? 0) > 1,
      decisions: linked,
      state: stateOf(report, group?.latest ?? report.version, linked),
    });
  }
  return board;
});

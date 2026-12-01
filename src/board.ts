import type { decodeDocumentJson } from "./schema.ts";
import { Effect, Schema } from "effect";

type Document = Effect.Success<ReturnType<typeof decodeDocumentJson>>;
export type Decision = Extract<Document, { type: "decision" }>;
export type Report = Exclude<Document, Decision>;

export type BoardEntry = {
  readonly report: Report;
  readonly decisions: readonly Decision[];
  readonly state: { readonly kind: "active" | "complete" } | { readonly kind: "superseded"; readonly version: number };
};

const reportTypes = {
  research: "Исследование",
  "option-choice": "Выбор варианта",
  review: "Ревью изменений",
  status: "Статус",
  "visual-review": "Визуальное ревью",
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

function isActive(report: Report): boolean {
  return report.nextStepOwner !== null ||
    (report.type === "status" && (report.remainingSteps.length > 0 || report.waitingOn.length > 0));
}

function stateOf(report: Report, latest: number): BoardEntry["state"] {
  if (latest > report.version) return { kind: "superseded", version: latest };
  return { kind: isActive(report) ? "active" : "complete" };
}

export const makeBoard = Effect.fnUntraced(function*(documents: readonly Document[]) {
  const reports = new Map<string, Report>();
  const latestVersions = new Map<string, number>();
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
      latestVersions.set(document.reportId, Math.max(latestVersions.get(document.reportId) ?? 0, document.version));
    }
  }

  const board = new Map<string, BoardEntry>();
  for (const [url, report] of reports) {
    const latest = latestVersions.get(report.reportId) ?? report.version;
    board.set(url, {
      report,
      decisions: decisions.get(url) ?? [],
      state: stateOf(report, latest),
    });
  }
  return board;
});

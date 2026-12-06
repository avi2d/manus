import { Schema } from "effect";
import type { Report } from "./board.ts";
import type { Brief } from "./brief.ts";
import { bodyDiagrams, bodyText, type BodyNode } from "./body-parts.ts";

export const noteKinds = ["section", "table-row", "diagram", "decision"] as const;
export type NoteKind = (typeof noteKinds)[number];

const SectionTarget = Schema.Struct({
  kind: Schema.Literal("section"),
  sectionId: Schema.String,
});
const TableRowTarget = Schema.Struct({
  kind: Schema.Literal("table-row"),
  table: Schema.String,
  row: Schema.Int.check(Schema.isGreaterThan(0)),
});
const DiagramTarget = Schema.Struct({
  kind: Schema.Literal("diagram"),
  diagramId: Schema.String,
});
const DecisionTarget = Schema.Struct({
  kind: Schema.Literal("decision"),
  questionId: Schema.String,
});
export const NoteTarget = Schema.Union([SectionTarget, TableRowTarget, DiagramTarget, DecisionTarget]);
export type NoteTarget = typeof NoteTarget.Type;

export const NoteOption = Schema.Struct({
  optionId: Schema.String,
  label: Schema.String,
  result: Schema.String,
});
export type NoteOption = typeof NoteOption.Type;

type BriefTable = { readonly caption: string; readonly rows: number };

function collectTables(nodes: readonly BodyNode[], into: BodyNode[]): void {
  for (const node of nodes) {
    if ("text" in node || node.tag === "diagram" || node.tag === "br") continue;
    if (node.tag === "table") {
      into.push(node);
      continue;
    }
    collectTables(node.children, into);
  }
}

function tableCaption(table: BodyNode): string | undefined {
  if ("text" in table || table.tag !== "table") return undefined;
  const caption = table.children.find((child) => !("text" in child) && child.tag === "caption");
  return caption === undefined ? undefined : bodyText(caption).trim();
}

function countTableRows(table: BodyNode): number {
  if ("text" in table || table.tag !== "table") return 0;
  let rows = 0;
  for (const section of table.children) {
    if ("text" in section || section.tag !== "tbody") continue;
    for (const row of section.children) {
      if (!("text" in row) && row.tag === "tr") rows += 1;
    }
  }
  return rows;
}

function briefTables(body: readonly BodyNode[]): BriefTable[] {
  const tables: BodyNode[] = [];
  collectTables(body, tables);
  const found: BriefTable[] = [];
  for (const table of tables) {
    const caption = tableCaption(table);
    if (caption !== undefined) found.push({ caption, rows: countTableRows(table) });
  }
  return found;
}

function diagramIds(report: Report): ReadonlyArray<string> {
  return report.type === "brief" ? bodyDiagrams(report.body).map(({ key }) => key)
    : report.diagrams.map(({ diagramId }) => diagramId);
}

function quoted(names: ReadonlyArray<string>): string {
  return names.map((name) => JSON.stringify(name)).join(", ");
}

function checkSectionTarget(report: Report, sectionId: string, hasRecordedDecisions: boolean): string | undefined {
  const sections = new Set(["conclusion", "context", "evidence"]);
  if (report.type === "brief") {
    sections.add("decision-context");
    if (report.questions.length > 0) sections.add("questions");
  } else if (report.type !== "status" || report.remainingSteps.length > 0) {
    sections.add("details");
  }
  if (hasRecordedDecisions) sections.add("decisions");
  if (report.claims.length > 0) sections.add("claims");
  if (report.type !== "brief" && report.diagrams.length > 0) sections.add("diagrams");
  if (sections.has(sectionId)) return undefined;
  return "The revision shows no section " + JSON.stringify(sectionId) + ". It shows " +
    quoted([...sections].sort()) + ".";
}

function checkTableRowTarget(report: Report, table: string, row: number): string | undefined {
  if (!Number.isInteger(row) || row < 1) {
    return "Write the table target as table:row with a row of 1 or more, such as options:1.";
  }
  if (report.type === "brief") {
    const found = briefTables(report.body).find((entry) => entry.caption === table);
    if (!found) return "The brief body shows no table " + JSON.stringify(table) + ".";
    if (row > found.rows) {
      return "Table " + JSON.stringify(table) + " has " + found.rows + " rows, so row " + row + " is past the end.";
    }
    return undefined;
  }
  if (report.type !== "option-choice") {
    return "The report has no tables. Target a section, diagram, or decision instead.";
  }
  if (table !== "options") return "The report has one table: options. Target options:N, where N is the option number.";
  if (row > report.options.length) {
    return "The options table has " + report.options.length + " options, so option " + row + " is past the end.";
  }
  return undefined;
}

function checkDiagramTarget(report: Report, diagramId: string): string | undefined {
  const diagrams = diagramIds(report);
  if (diagrams.includes(diagramId)) return undefined;
  if (diagrams.length === 0) {
    return "The revision names no diagrams. Target a section, table row, or decision instead.";
  }
  return "The revision draws no diagram " + JSON.stringify(diagramId) + ". It draws " + quoted(diagrams) + ".";
}

export type ReportQuestion = Brief["questions"][number];

export function reportQuestions(report: Report): readonly ReportQuestion[] {
  if (report.type === "brief") return report.questions;
  if (report.type !== "option-choice") return [];
  const { question, options, recommendation } = report;
  return [{ questionId: "question", question, options, recommendation }];
}

export function reportQuestionOptions(report: Report, questionId: string): NoteOption[] | undefined {
  return reportQuestions(report).find((question) => question.questionId === questionId)?.options
    .map(({ optionId, label, result }) => ({ optionId, label, result }));
}

function checkDecisionTarget(report: Report, questionId: string): string | undefined {
  if (reportQuestionOptions(report, questionId)) return undefined;
  if (report.type === "brief") {
    return "The brief asks no question " + JSON.stringify(questionId) + ". It asks " +
      quoted(report.questions.map((question) => question.questionId)) + ".";
  }
  if (report.type === "option-choice") return "The report asks one question called \"question\". Name it as the target.";
  return "The report asks no questions, so nothing here takes a decision note. Target a section, table row, or diagram instead.";
}

export function checkNoteTarget(report: Report, target: NoteTarget, hasRecordedDecisions = false): string | undefined {
  switch (target.kind) {
    case "section": return checkSectionTarget(report, target.sectionId, hasRecordedDecisions);
    case "table-row": return checkTableRowTarget(report, target.table, target.row);
    case "diagram": return checkDiagramTarget(report, target.diagramId);
    case "decision": return checkDecisionTarget(report, target.questionId);
  }
}

export function targetLabel(target: NoteTarget, reportType: Report["type"]): string {
  switch (target.kind) {
    case "section": return "Section " + target.sectionId;
    case "table-row": return reportType === "option-choice"
      ? "Table " + target.table + ", option " + target.row
      : "Table " + target.table + ", row " + target.row;
    case "diagram": return "Diagram " + target.diagramId;
    case "decision": return "Decision " + target.questionId;
  }
}

export function parseTargetInput(kind: NoteKind, input: string): { target: NoteTarget } | { error: string } {
  const text = input.trim();
  if (!text) return { error: "Name the target the note is about." };
  if (kind === "table-row") {
    const split = text.lastIndexOf(":");
    const table = text.slice(0, Math.max(split, 0)).trim();
    const count = Number(text.slice(split + 1));
    if (split < 0 || !table || !Number.isInteger(count) || count < 1) {
      return { error: "Write the table target as table:row, such as options:1." };
    }
    return { target: { kind, table, row: count } };
  }
  if (kind === "section") return { target: { kind, sectionId: text } };
  if (kind === "diagram") return { target: { kind, diagramId: text } };
  return { target: { kind, questionId: text } };
}

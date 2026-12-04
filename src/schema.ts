import { outlineSchema } from "./report-outline.ts";
import { Result, Schema } from "effect";
import { decodeExcalidraw } from "./excalidraw-scene.ts";
import { MainText, Markdown } from "./markdown.ts";

export const recordIdPattern = /^[a-z0-9][a-z0-9._-]*$/iu;

const maxMermaidSource = 4000;
export const DiagramNotation = Schema.Literals(["mermaid", "excalidraw"]);
export type DiagramNotation = typeof DiagramNotation.Type;

export function diagramSourceIssue(notation: DiagramNotation, source: string): string | undefined {
  if (notation === "excalidraw") {
    const scene = decodeExcalidraw(source);
    return Result.isFailure(scene) ? scene.failure : undefined;
  }
  if (!/\S/u.test(source)) return "Add diagram source text to the diagram.";
  if (source.length >= maxMermaidSource) return `Keep diagram source under ${maxMermaidSource} characters.`;
}

const SchemaVersion = Schema.Finite.pipe(
  Schema.refine((version): version is 1 => version === 1, { message: "Unsupported schema version; expected 1" }),
);
const PositiveInteger = Schema.Int.check(Schema.isGreaterThan(0));
const UtcTimestamp = Schema.String.check(Schema.makeFilter((value) => {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u.test(value)) {
    const date = new Date(value);
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === value.slice(0, 19)) return;
  }
  return "Expected a UTC timestamp such as 2026-01-01T09:00:00Z";
}));
const Id = Schema.String.check(Schema.isPattern(recordIdPattern, {
  message: "Expected an ID made of letters, digits, dots, underscores, or hyphens",
}));
const GitSha = Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu, {
  message: "Expected a full Git SHA",
}));
const Actor = Schema.Struct({
  kind: Schema.Literals(["person", "agent"]),
  name: Markdown,
});

const evidenceFields = {
  evidenceId: Id,
  source: Markdown,
  excerpt: Markdown,
  artifactVersion: Markdown,
  environment: Markdown,
  observedAt: UtcTimestamp,
};
const Evidence = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("artifact"), ...evidenceFields }),
  Schema.Struct({
    kind: Schema.Literal("run"),
    ...evidenceFields,
    input: Markdown,
    command: Markdown,
    expectation: Schema.Struct({ source: Markdown, result: Markdown }),
    observedResult: Markdown,
    output: Markdown,
  }),
]);

function questionFieldsFor(mainText: typeof Markdown) {
  const Recommendation = Schema.Struct({
    optionId: Id,
    basis: mainText,
  });
  const optionFields = {
    optionId: Id,
    label: mainText,
    result: mainText,
  };
  const Option = Schema.Struct(optionFields);
  const questionFields = {
    question: mainText,
    options: Schema.TupleWithRest(Schema.Tuple([Option, Option]), [Option]),
    recommendation: Recommendation,
  };
  return { optionFields, questionFields };
}

function commonReportFields(mainText: typeof Markdown) {
  const claimFields = {
    claimId: Id,
    kind: Schema.Literals(["observation", "inference", "unknown"]),
    text: mainText,
  };
  const Claim = Schema.Union([
    Schema.Struct({
      ...claimFields,
      checkStatus: Schema.Literals(["checked", "partially-checked"]),
      evidenceIds: Schema.NonEmptyArray(Id),
    }),
    Schema.Struct({ ...claimFields, checkStatus: Schema.Literal("not-checked"), evidenceIds: Schema.Array(Id) }),
  ]);
  return {
    ...outlineSchema(mainText),
    schemaVersion: SchemaVersion,
    reportId: Id,
    version: PositiveInteger,
    reportedAt: Schema.optionalKey(UtcTimestamp),
    subject: mainText,
    author: Actor,
    scope: mainText,
    conclusion: mainText,
    claims: Schema.Array(Claim),
    evidence: Schema.Array(Evidence),
    checks: Schema.optionalKey(Schema.Array(Markdown)),
    limits: Schema.Array(mainText),
  };
}

function diagramSchema(mainText: typeof Markdown) {
  return Schema.Struct({
    diagramId: Id,
    notation: DiagramNotation,
    source: Schema.String,
    title: mainText,
    description: mainText,
    evidenceIds: Schema.optionalKey(Schema.Array(Id)),
  }).check(Schema.makeFilter(({ notation, source }) => {
    const issue = diagramSourceIssue(notation, source);
    if (issue) return { path: ["source"], issue };
  }));
}

type Diagram = Pick<ReturnType<typeof diagramSchema>["Type"], "diagramId" | "evidenceIds">;

function legacyReportShape(
  mainText: typeof Markdown,
  common: ReturnType<typeof commonReportFields>,
  questions: ReturnType<typeof questionFieldsFor>,
) {
  const reportFields = {
    ...common,
    diagrams: Schema.NonEmptyArray(diagramSchema(mainText)),
    nextStepOwner: Schema.NullOr(Actor),
  };
  const Research = Schema.Struct({
    ...reportFields,
    type: Schema.Literal("research"),
    question: mainText,
    method: Markdown,
    findingClaimIds: Schema.NonEmptyArray(Id),
    negativeResultClaimIds: Schema.Array(Id),
    assumptions: Schema.Array(mainText),
    notChecked: Schema.Array(mainText),
  });

  const AssessedOption = Schema.Struct({
    ...questions.optionFields,
    reversibility: mainText,
    assessments: Schema.NonEmptyArray(Schema.Struct({ criterionId: Id, result: mainText })),
  });
  const Choice = Schema.Struct({
    ...reportFields,
    type: Schema.Literal("option-choice"),
    question: mainText,
    criteria: Schema.NonEmptyArray(Schema.Struct({ criterionId: Id, label: mainText })),
    options: Schema.TupleWithRest(Schema.Tuple([AssessedOption, AssessedOption]), [AssessedOption]),
    recommendation: questions.questionFields.recommendation,
  });

  const Check = Schema.Union([
    Schema.Struct({ name: mainText, status: Schema.Literal("passed"), evidenceId: Id }),
    Schema.Struct({ name: mainText, status: Schema.Literal("failed"), evidenceId: Id }),
    Schema.Struct({
      name: mainText,
      status: Schema.Literal("not-run"),
      reason: Markdown,
    }),
  ]);
  const Review = Schema.Struct({
    ...reportFields,
    type: Schema.Literal("review"),
    sha: GitSha,
    change: Markdown,
    requiredChecks: Schema.Array(Check),
    risk: mainText,
    rollback: mainText,
  });

  const Status = Schema.Struct({
    ...reportFields,
    type: Schema.Literal("status"),
    changeClaimIds: Schema.Array(Id),
    remainingSteps: Schema.Array(Schema.Struct({ step: mainText, check: Markdown })),
    waitingOn: Schema.Array(Schema.Struct({ owner: Actor, response: mainText })),
    uncertainties: Schema.Array(Schema.Struct({ unknown: mainText, firstCheck: Markdown })),
  });

  const VisualReview = Schema.Struct({
    ...reportFields,
    type: Schema.Literal("visual-review"),
    input: Markdown,
    browser: Markdown,
    viewport: Schema.Struct({ width: PositiveInteger, height: PositiveInteger }),
    beforeEvidenceId: Id,
    afterEvidenceId: Id,
    findings: Schema.Array(Schema.Struct({
      claimId: Id,
      location: Markdown,
      textAlternative: Markdown,
    })),
    verdict: Schema.Literals(["accept", "request-changes"]),
  });
  return Schema.Union([Research, Choice, Review, Status, VisualReview]);
}

function documentShapes(mainText: typeof Markdown) {
  const common = commonReportFields(mainText);
  const questions = questionFieldsFor(mainText);
  const Brief = Schema.Struct({
    ...common,
    type: Schema.Literal("brief"),
    nextStep: Schema.NullOr(Schema.Struct({ action: mainText, owner: Actor })),
    questions: Schema.Array(Schema.Struct({ questionId: Id, ...questions.questionFields })),
  });
  const Decision = Schema.Struct({
    schemaVersion: SchemaVersion,
    type: Schema.Literal("decision"),
    decisionId: Id,
    report: Schema.Struct({ reportId: Id, version: PositiveInteger }),
    ...questions.questionFields,
    selectedOptionId: Id,
    decidedBy: Actor,
    decidedAt: UtcTimestamp,
    reason: Schema.optionalKey(Markdown),
  });
  return { Brief, Report: legacyReportShape(mainText, common, questions), Decision };
}

type Shapes = ReturnType<typeof documentShapes>;

type Path = ReadonlyArray<string | number>;
type Issue = { readonly path: Path; readonly issue: string };

function collectIds(issues: Issue[], ids: Iterable<readonly [string, Path]>): ReadonlySet<string> {
  const seen = new Set<string>();
  for (const [id, path] of ids) {
    if (seen.has(id)) issues.push({ path, issue: `Repeated ID: ${id}` });
    seen.add(id);
  }
  return seen;
}

function checkReference(
  issues: Issue[],
  allowed: ReadonlySet<string>,
  id: string,
  path: Path,
  target: string,
): void {
  if (!allowed.has(id)) issues.push({ path, issue: `No ${target} with ID: ${id}` });
}

function checkReferences(
  issues: Issue[],
  allowed: ReadonlySet<string>,
  ids: readonly string[],
  path: Path,
  target: string,
): void {
  collectIds(issues, ids.map((id, i) => [id, [...path, i]]));
  ids.forEach((id, i) => checkReference(issues, allowed, id, [...path, i], target));
}

function checkOptions(
  issues: Issue[],
  options: ReadonlyArray<{ readonly optionId: string }>,
  recommendation: { readonly optionId: string },
): ReadonlySet<string> {
  const optionIds = collectIds(issues, options.map((option, i) => [option.optionId, ["options", i, "optionId"]]));
  checkReference(issues, optionIds, recommendation.optionId, ["recommendation", "optionId"], "option");
  return optionIds;
}

function checkDiagrams(
  issues: Issue[],
  diagrams: ReadonlyArray<Diagram>,
  evidenceIds: ReadonlySet<string>,
): void {
  collectIds(issues, diagrams.map((diagram, i) => [diagram.diagramId, ["diagrams", i, "diagramId"]]));
  diagrams.forEach((diagram, i) => {
    checkReferences(issues, evidenceIds, diagram.evidenceIds ?? [], ["diagrams", i, "evidenceIds"], "evidence record");
  });
}

function checkReportLinks(issues: Issue[], report: Pick<Shapes["Brief"]["Type"], "claims" | "evidence">) {
  const claimIds = collectIds(issues, report.claims.map((claim, i) => [claim.claimId, ["claims", i, "claimId"]]));
  const evidenceIds = collectIds(
    issues,
    report.evidence.map((record, i) => [record.evidenceId, ["evidence", i, "evidenceId"]]),
  );
  report.claims.forEach((claim, i) => {
    checkReferences(issues, evidenceIds, claim.evidenceIds, ["claims", i, "evidenceIds"], "evidence record");
  });
  return { claimIds, evidenceIds };
}

function briefIssues(report: Shapes["Brief"]["Type"]): Issue[] {
  const issues: Issue[] = [];
  checkReportLinks(issues, report);
  collectIds(issues, report.questions.map(({ questionId }, i) => [questionId, ["questions", i, "questionId"]]));
  report.questions.forEach((question, i) => {
    const questionIssues: Issue[] = [];
    checkOptions(questionIssues, question.options, question.recommendation);
    issues.push(...questionIssues.map(({ path, issue }) => ({ path: ["questions", i, ...path], issue })));
  });
  return issues;
}

function reportIssues(report: Shapes["Report"]["Type"]): Issue[] {
  const issues: Issue[] = [];
  const { claimIds, evidenceIds } = checkReportLinks(issues, report);
  checkDiagrams(issues, report.diagrams, evidenceIds);

  switch (report.type) {
    case "research": {
      const checkedClaimIds = new Set(
        report.claims.filter((claim) => claim.checkStatus !== "not-checked").map(({ claimId }) => claimId),
      );
      for (const field of ["findingClaimIds", "negativeResultClaimIds"] as const) {
        checkReferences(issues, checkedClaimIds, report[field], [field], "checked or partially checked claim");
      }
      break;
    }
    case "option-choice": {
      checkOptions(issues, report.options, report.recommendation);
      const criteria = collectIds(
        issues,
        report.criteria.map((criterion, i) => [criterion.criterionId, ["criteria", i, "criterionId"]]),
      );
      report.options.forEach((option, i) => {
        const path = ["options", i, "assessments"];
        const assessed = collectIds(
          issues,
          option.assessments.map(({ criterionId }, j) => [criterionId, [...path, j, "criterionId"]]),
        );
        option.assessments.forEach(({ criterionId }, j) => {
          checkReference(issues, criteria, criterionId, [...path, j, "criterionId"], "criterion");
        });
        for (const criterion of criteria) {
          if (!assessed.has(criterion)) issues.push({ path, issue: `Missing assessment for criterion: ${criterion}` });
        }
      });
      break;
    }
    case "review":
      report.requiredChecks.forEach((check, i) => {
        if (check.status !== "not-run") {
          checkReference(issues, evidenceIds, check.evidenceId, ["requiredChecks", i, "evidenceId"], "evidence record");
        }
      });
      break;
    case "status":
      checkReferences(issues, claimIds, report.changeClaimIds, ["changeClaimIds"], "claim");
      break;
    case "visual-review":
      checkReference(issues, evidenceIds, report.beforeEvidenceId, ["beforeEvidenceId"], "evidence record");
      checkReference(issues, evidenceIds, report.afterEvidenceId, ["afterEvidenceId"], "evidence record");
      if (report.beforeEvidenceId === report.afterEvidenceId) {
        issues.push({ path: ["afterEvidenceId"], issue: "Before and after must use different evidence records" });
      }
      collectIds(issues, report.findings.map(({ claimId }, i) => [claimId, ["findings", i, "claimId"]]));
      report.findings.forEach(({ claimId }, i) => {
        checkReference(issues, claimIds, claimId, ["findings", i, "claimId"], "claim");
      });
      break;
  }
  return issues;
}

function decisionIssues(decision: Shapes["Decision"]["Type"]): Issue[] {
  const issues: Issue[] = [];
  const optionIds = checkOptions(issues, decision.options, decision.recommendation);
  checkReference(issues, optionIds, decision.selectedOptionId, ["selectedOptionId"], "option");
  return issues;
}

function documentSchemas(mainText: typeof Markdown) {
  const { Brief, Report, Decision } = documentShapes(mainText);
  const BriefRecords = Brief.check(Schema.makeFilter(briefIssues));
  const DocumentSchema = Schema.Union([
    Report.check(Schema.makeFilter(reportIssues)),
    Decision.check(Schema.makeFilter(decisionIssues)),
  ]);
  return { BriefRecords, DocumentSchema };
}

export const parseOptions = { errors: "all", onExcessProperty: "error" } as const;
const authoringSchemas = documentSchemas(MainText);
const storedSchemas = documentSchemas(Markdown);
export const BriefRecords = authoringSchemas.BriefRecords;
export const StoredBriefRecords = storedSchemas.BriefRecords;
export const decodeDocument = Schema.decodeUnknownEffect(authoringSchemas.DocumentSchema, parseOptions);
export const decodeDocumentJson = Schema.decodeUnknownEffect(Schema.fromJsonString(authoringSchemas.DocumentSchema), parseOptions);
export const decodeStoredDocumentJson = Schema.decodeUnknownEffect(Schema.fromJsonString(storedSchemas.DocumentSchema), parseOptions);

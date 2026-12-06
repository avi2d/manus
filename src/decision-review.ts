import type { Report } from "./board.ts";
import { reportQuestions, type ReportQuestion } from "./note-targets.ts";
import {
  createDraft,
  deliverDraft,
  notesFor,
  sentDecisionChoice,
  type NoteDraft,
  type NotesFile,
  type NotesForRevision,
  type SentChoice,
  type SentNote,
} from "./notes.ts";

export type QuestionReview = {
  readonly question: ReportQuestion;
  readonly choice: SentChoice | undefined;
  readonly draft: NoteDraft | undefined;
};

function selectionDraft(drafts: readonly NoteDraft[], questionId: string): NoteDraft | undefined {
  return drafts.findLast((draft) => draft.target.kind === "decision" &&
    draft.target.questionId === questionId && draft.selectedOptionId !== undefined);
}

export function questionReviews(report: Report, notes: NotesForRevision): readonly QuestionReview[] {
  return reportQuestions(report).map((question) => ({
    question,
    choice: sentDecisionChoice(notes.sent, question.questionId),
    draft: selectionDraft(notes.drafts, question.questionId),
  }));
}

function questionComplete({ choice }: QuestionReview): boolean {
  return choice?.answer !== undefined && choice.firstmate?.state !== "pending";
}

export function decisionProgress(reviews: readonly QuestionReview[]): { total: number; answered: number } {
  return { total: reviews.length, answered: reviews.filter(questionComplete).length };
}

export function isRevisionComplete(reviews: readonly QuestionReview[], sent: readonly SentNote[]): boolean {
  return reviews.length > 0 && reviews.every(questionComplete) && sent.every((note) => note.answer !== undefined);
}

function digest(data: readonly unknown[]): string {
  return new Bun.CryptoHasher("sha256").update(JSON.stringify(data)).digest("hex");
}

export function recommendationKey(report: Report): string {
  return digest([report.reportId, report.version, reportQuestions(report)]);
}

export function sendRecommendations(
  store: NotesFile,
  report: Report,
  key: string,
  sentAt: string,
): { store: NotesFile; skippedSent: readonly string[] } | { error: string } {
  if (key !== recommendationKey(report)) {
    return { error: "The questions or recommendations changed. Check them before sending." };
  }
  const reviews = questionReviews(report, notesFor(store, report.reportId, report.version));
  const skippedSent: string[] = [];
  let current = store;
  for (const { question, choice, draft } of reviews) {
    if (choice) {
      skippedSent.push(question.questionId);
      continue;
    }
    if (draft) continue;
    const identity = digest([report.reportId, report.version, question.questionId]);
    const draftId = "d-recommended-" + identity;
    const idempotencyKey = "k-recommended-" + identity;
    const created = createDraft(current, report, {
      draftId,
      idempotencyKey,
      reportId: report.reportId,
      version: report.version,
      target: { kind: "decision", questionId: question.questionId },
      selectedOptionId: question.recommendation.optionId,
      text: "",
      createdAt: sentAt,
    });
    if ("error" in created) return created;
    const delivered = deliverDraft(created.store, report, draftId, idempotencyKey, sentAt, false);
    if ("error" in delivered) return delivered;
    current = delivered.store;
  }
  return { store: current, skippedSent };
}

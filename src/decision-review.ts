import type { Report } from "./board.ts";
import { reportQuestions, type ReportQuestion } from "./note-targets.ts";
import { createDraft, deliverDraft, notesFor, sentDecisionChoice, type NotesFile, type SentChoice, type SentNote } from "./notes.ts";

export type QuestionReview = { readonly question: ReportQuestion; readonly choice: SentChoice | undefined };

export function questionReviews(report: Report, sent: readonly SentNote[]): readonly QuestionReview[] {
  return reportQuestions(report).map((question) => ({ question, choice: sentDecisionChoice(sent, question.questionId) }));
}

export function decisionProgress(reviews: readonly QuestionReview[]): { total: number; answered: number; complete: boolean } {
  const total = reviews.length;
  const answered = reviews.filter(({ choice }) => choice?.answer !== undefined).length;
  return { total, answered, complete: total > 0 && answered === total };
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
  const reviews = questionReviews(report, notesFor(store, report.reportId, report.version).sent);
  const skippedSent: string[] = [];
  let current = store;
  for (const { question, choice } of reviews) {
    if (choice) {
      skippedSent.push(question.questionId);
      continue;
    }
    if (!question.recommendation) continue;
    const identity = digest([report.reportId, report.version, question.questionId]);
    const draftId = "d-recommended-" + identity;
    const idempotencyKey = "k-recommended-" + identity;
    const draft = createDraft(current, report, {
      draftId,
      idempotencyKey,
      reportId: report.reportId,
      version: report.version,
      target: { kind: "decision", questionId: question.questionId },
      selectedOptionId: question.recommendation.optionId,
      text: "",
      createdAt: sentAt,
    });
    if ("error" in draft) return draft;
    const delivered = deliverDraft(draft.store, report, draftId, idempotencyKey, sentAt, false);
    if ("error" in delivered) return delivered;
    current = delivered.store;
  }
  return { store: current, skippedSent };
}

export const maxParagraphWords = 35;
const words = new Intl.Segmenter("en", { granularity: "word" });

export function paragraphIssue(text: string): string | undefined {
  let count = 0;
  for (const word of words.segment(text)) {
    if (word.isWordLike && ++count > maxParagraphWords) {
      return `Keep each paragraph or bullet to ${maxParagraphWords} words. Split it or move verification detail to Evidence and checks.`;
    }
  }
}

export const sourceLinkFix = "Move source links to an evidence record or a check in Evidence and checks.";

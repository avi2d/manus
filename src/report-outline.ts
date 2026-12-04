import { MainText, type Markdown } from "./markdown.ts";

export type Outline = Record<
  "Goal and expected result" | "Current situation and facts" | "Already done" | "Constraints and inputs" | "Clear ask",
  typeof Markdown
>;

export function outlineSchema(text: typeof Markdown): Outline {
  return {
    "Goal and expected result": text,
    "Current situation and facts": text,
    "Already done": text,
    "Constraints and inputs": text,
    "Clear ask": text,
  };
}

export const reportOutline = outlineSchema(MainText);

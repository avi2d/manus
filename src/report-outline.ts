import { MainText, type Markdown } from "./markdown.ts";

export function outlineSchema(text: typeof Markdown) {
  return {
    "Goal and expected result": text,
    "Current situation and facts": text,
    "Already done": text,
    "Constraints and inputs": text,
    "Clear ask": text,
  };
}

export const reportOutline = outlineSchema(MainText);

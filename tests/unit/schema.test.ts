import { expect, test } from "bun:test";
import { Effect } from "effect";
import decision from "../../examples/decision.json";
import choice from "../../examples/option-choice.json";
import research from "../../examples/research.json";
import review from "../../examples/review.json";
import status from "../../examples/status.json";
import visualReview from "../../examples/visual-review.json";
import { decodeDocument } from "../../src/schema.ts";

test.each([
  ["research", research],
  ["option-choice", choice],
  ["review", review],
  ["status", status],
  ["visual-review", visualReview],
  ["decision", decision],
] as const)("decodes the %s example without reclassifying it", async (kind, sample) => {
  const document = await Effect.runPromise(decodeDocument(sample));
  expect(document.type).toBe(kind);
});

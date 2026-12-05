import { Console, Effect } from "effect";
import { maxParagraphWords } from "./report-prose.ts";

const opening = `Every report needs five text fields: Goal and expected result; Current situation and facts; Already done; Constraints and inputs; Clear ask.
Use these exact keys in the report records. Put one decision in each question, with options, outcomes, and a recommendation. When nothing needs a decision, write "For information, nothing to decide."
Write the title as a plain statement of the answer. Give the next action and its owner, or say none remains.
Open a brief with short theses: one sentence and one bold key phrase per item. Put an Excalidraw diagram next.
If you compare options, parts, or states, put a small table right after the diagram. Use a few rows and short cells. Use a top-level table in a brief, or the option records in a version 1 option choice.
Write the main sections as short bullets or one- or two-sentence paragraphs, at most ${maxParagraphWords} words each. Separate what you saw, what you inferred, and what you did not check.
Put source links, file paths, commit SHAs, commands, and verification steps in the evidence or checks records at the bottom. Do not write “Check.” paragraphs in the main sections.
The board and offline copy put these records in the collapsed Evidence and checks section. Refer to an evidence record in a brief with a #evidence-ID link; it displays as a numbered marker, not source link text.`;

const playbooks = {
  explanation: `State the result before the mechanism. Show the observation behind it and name the limit.
Good: “The lamp stayed on after restart. The three restart logs show power restored. We did not test a power cut.”
Bad: “We investigated the lamp. Here is everything we tried.”`,
  comparison: `Give the answer in the title and use a small table to compare each option against the same criteria. Keep advice separate from approval.
Good: “Keep the desk lamp.” Columns: Option | Outlet | Wiring. Rows: Desk lamp | Uses one | No change; Wall lamp | Frees one | Drill two holes.
Bad: “Lamp investigation.” Separate paragraphs describe each lamp, with the recommendation buried in the last one.`,
  table: `Use a table when each row answers the same questions. Give the takeaway above it, label the columns, and put units and statuses in words.
Good: “Only the window desk met the threshold.” Columns: Desk | Light (lux) | Result. Row: Window | 510 | Pass.
Bad: Columns: Name | Number | Color. Row: Window | 510 | Green.`,
  input: `Ask one question at a time. Name what each answer causes, and say what you recommend and why. Use the typed question and decision records. Review notes stay drafts on the board until the reviewer presses Send, and the receipt shows the send and the agent answer.
Good: “Which lamp should we keep? Desk: leave the wiring alone. Wall: schedule an electrician. I recommend Desk because no wiring changes are needed. Waiting for the room owner.”
Bad: “Desk is preselected. We counted your choice as sent.”`,
  diagram: `Visualization over text: show the main point instead of explaining it in a long paragraph. Every report requires at least one Excalidraw scene.
Put it in a report's diagrams field or as a <diagram> part in a brief body. Set notation to excalidraw and supply the .excalidraw file as JSON text. Give the diagram a title and a description that carries the same point.
Good: Title “What happens when the timer ends?” Draw two boxes, “Timer expires” and “Lamp turns off,” joined by an arrow. Description: “The timer turns off the lamp.”
Bad: “Room architecture.” Four unlabeled arrows and no text description.
The manus render command draws the picture, and so does the board at startup. Restart the board to show a report saved while it runs.
Mermaid and unsupported Excalidraw scenes fail validation. If a diagram fails to draw, the board shows its title, description, and a named error instead.
The manus export command carries the drawn picture into the offline copy.`,
  plan: `Name the starting state and the result you want. Give each step a check and name the owner of any next action. Label proposed screens and results as proposals.
Good: “The timer loses its schedule on restart. Save the schedule in settings, then restart and check that the next switch-off time is unchanged. The maintainer owns the change.”
Bad: “Improve timer reliability, then test.”`,
  code: `Explain what changes in the main text. Put verification commands and paths in Evidence and checks. Label an example as an example, not as a deployed change.
Good: “The timer saves its switch-off time.” In checks: Restart once and compare the next switch-off time with the value saved by timer.ts.
Bad: A full file dump with no path, no expected result, and no indication of what changed.`,
};

const topics = Object.keys(playbooks);
const usage = `Usage: manus guide [${topics.join("|")}]`;

function isTopic(value: string): value is keyof typeof playbooks {
  return Object.hasOwn(playbooks, value);
}

export const guide = Effect.fnUntraced(function*(args: readonly string[]) {
  const [topic, ...extra] = args;
  if (extra.length || (topic !== undefined && !isTopic(topic))) {
    yield* Console.error(usage);
    return 2;
  }
  const sections: ReadonlyArray<readonly [string, string]> =
    topic === undefined ? Object.entries(playbooks) : [[topic, playbooks[topic]]];
  yield* Console.log([opening, ...sections.map(([name, text]) =>
    `${name.charAt(0).toUpperCase()}${name.slice(1)}\n${text}`)].join("\n\n"));
  return 0;
});

import { Console, Effect } from "effect";

const opening = `Every report needs five text fields: Goal and expected result; Current situation and facts; Already done; Constraints and inputs; Clear ask.
Use these exact keys in the report records. Put one decision in each question, with options, outcomes, and a recommendation. When nothing needs a decision, write "For information, nothing to decide."
Lead with the answer or the decision the reader faces. Give the next action and its owner, or say none remains.
Put the evidence beside the claim it supports. Separate what you saw, what you inferred, and what you did not check.
Use prose for why, a comparison or table for differences, and a figure for a relationship. Keep only the detail that changes the answer or lets the reader check it.
For a brief, open with a list of decision theses: one short sentence and one bold key phrase per item. Show the main point in an Excalidraw or Mermaid diagram before the detail.`;

const playbooks = {
  explanation: `State the result before the mechanism. Show the observation behind it and name the limit.
Good: “The lamp stayed on after restart. The three restart logs show power restored. We did not test a power cut.”
Bad: “We investigated the lamp. Here is everything we tried.”`,
  comparison: `Use the same criteria on both sides. Show what changes, what it costs, and whether you can undo it. Keep advice separate from approval.
Good: “Keep the desk lamp: no rewiring, one outlet used. Fit a wall lamp: free the outlet, drill two holes. I recommend keeping the desk lamp.”
Bad: “The desk lamp is cheaper. The wall lamp looks nicer. The choice is settled.”`,
  table: `Use a table when each row answers the same questions. Give the takeaway above it, label the columns, and put units and statuses in words.
Good: “Only the window desk met the threshold.” Columns: Desk | Light (lux) | Result. Row: Window | 510 | Pass.
Bad: Columns: Name | Number | Color. Row: Window | 510 | Green.`,
  input: `Ask one question at a time. Name what each answer causes, and say what you recommend and why. Use the typed question and decision records. Review notes stay drafts on the board until the reviewer presses Send, and the receipt shows the send and the agent answer.
Good: “Which lamp should we keep? Desk: leave the wiring alone. Wall: schedule an electrician. I recommend Desk because no wiring changes are needed. Waiting for the room owner.”
Bad: “Desk is preselected. We counted your choice as sent.”`,
  diagram: `Visualization over text: show the main point instead of explaining it in a long paragraph. Every report requires at least one Excalidraw or Mermaid diagram.
Put it in a report's diagrams field or as a <diagram> part in a brief body. Give the source, a title, and a text description that carries the same point.
Good: Title “What happens when the timer ends?” Source: flowchart LR; Timer -->|turns off| Lamp. Description: “The timer turns off the lamp.”
Bad: “Room architecture.” Four unlabeled arrows and no text description.
The manus render command draws the picture, and so does the board at startup. Restart the board to show a report saved while it runs.
An unsupported Excalidraw scene fails validation. If a diagram fails to draw, the board shows its title, description, and a named error instead.
The manus export command carries the drawn picture into the offline copy.`,
  plan: `Name the starting state and the result you want. Give each step a check and name the owner of any next action. Label proposed screens and results as proposals.
Good: “The timer loses its schedule on restart. Save the schedule in settings, then restart and check that the next switch-off time is unchanged. The maintainer owns the change.”
Bad: “Improve timer reliability, then test.”`,
  code: `Show just the code needed to explain the behavior. Say where it belongs and how to check the result. Label an example as an example, not as a deployed change.
Good: “Example in timer.ts: store(nextOffAt). Restart once and compare the next switch-off time with the saved value.”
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

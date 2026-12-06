---
kind: reference
---
# Version 1 file format

manus accepts UTF-8 JSON reports and decision records with `schemaVersion: 1`.
The `type` field selects the document shape.
The schema in [`src/schema.ts`](../src/schema.ts) defines the field names and types.
The `.html` and `.report.json` extensions use the separate [pilot report body format](report-body.md).

## Reports

Every report requires five nonblank [text](#text) fields, including briefs.
Use these exact keys in the report object or in the records of a brief:

1. `Goal and expected result`: What should the work achieve?
2. `Current situation and facts`: What does the reader know now?
3. `Already done`: What did someone finish or verify?
4. `Constraints and inputs`: Which limits or inputs could change the answer?
5. `Clear ask`: What should the reader decide?

If there is no decision, write “For information, nothing to decide.”
The board and offline copy show the sections in this order regardless of JSON key order.
Keep each paragraph or bullet to 35 words.
Put source links and verification steps in **Evidence and checks**, not in the five sections.
These prose rules apply when validating or publishing a file.
Stored reports remain readable under the earlier prose rules, with structural and safety checks enabled.
Decision records refer to a report and do not repeat its sections.

Each report names its subject, author, scope, conclusion, limits, and next-step owner.
A report's `version` is a positive integer revision of that `reportId`, not the format version.
Each revision may record when it was written as `reportedAt`.
Use a UTC timestamp such as `2026-01-01T09:00:00Z`.
The board shows that date and time on the report's row, and shows no date when the field is missing.
Set `nextStepOwner` to `null` if no one has a next step.
Set the optional `taskId` to the exact Firstmate task ID that owns the report revision.
A task ID starts with an ASCII letter or digit and can also contain dots, underscores, and hyphens.
Do not use a pane name or a path.

| Report type | Content in addition to the common fields |
| --- | --- |
| [`research`](../examples/research.json) | Question, method, links to findings and negative results, assumptions, and what was not checked. |
| [`option-choice`](../examples/option-choice.json) | Question, at least two options, their results and reversibility, the same criteria for each, and a recommendation with its basis. |
| [`review`](../examples/review.json) | Full Git SHA, change reference, required checks and their results or reasons for not running, risk, and rollback. |
| [`status`](../examples/status.json) | Links to changes, remaining steps with checks, who needs to respond, and unknowns with the first check for each. |
| [`visual-review`](../examples/visual-review.json) | Shared input, browser, viewport in CSS pixels, evidence for the before and after versions, findings with locations and text alternatives, and a verdict. |

In research, each finding and negative result links to a checked or partially checked claim.
An option choice includes leaving things as they are when that is an option.
In a visual review, use separate evidence records for the before and after states.

## Claims and evidence

Claims distinguish observations, inferences, and unknowns.
A checked or partially checked claim must link to at least one evidence record in the same report.
IDs are unique within each collection that defines them.
The same ID can identify different kinds of records, such as a claim and an evidence record.

Evidence records name the source, exact excerpt, artifact version or SHA, environment, and observation time.
A run also records its input, command, the source and value of an independent expectation, the observed result, and the path to the output.
Use a UTC timestamp such as `2026-01-01T09:00:00Z`.
Add an optional `checks` array of Markdown strings for verification steps that do not belong to a single evidence record.
The board and offline copy show evidence records and checks at the bottom in a section that starts collapsed.
Claim text and unsuccessful check summaries stay visible above the proof.

## Decisions

A [decision record](../examples/decision.json) stores one question, the offered options and their results, a recommendation with its basis, and the selected option.
It records who decided, as a person or agent, and when.
The optional `reason` holds the decider's own reason for the choice.
It is separate from `recommendation.basis`, which holds the basis for the recommendation.
Its `report` field identifies the exact `reportId` and `version`.
A decision record does not execute the selected option.

## Review notes

Each report revision shows a review notes section on the board.
A note targets one section, table row, diagram, or decision on that revision.
A decision note snapshots the offered options and the proposed selection at draft time.
A decision note may carry a proposed selection with no text.
Once a decision note with a selection is sent, the board refuses another selection for the same question on that revision.
Drafts persist across reloads and the board delivers them only when you press Send.
The board can also send recommended choices directly, without saving drafts.
It skips a question that already has a sent choice or a saved decision draft with a selection.
A failed send keeps the draft and names the error, and a retry with the same send key delivers once.
A sent note carries a receipt with the accepted time, then the agent answer with its time.
An answer to a decision note lands only when the stored options still match the revision shown.
The board reads and writes drafts in a `.manus-notes` directory beside the reports.
For a report with a `taskId`, the sent choice also records that task ID and whether Firstmate delivery is pending or confirmed.
The board keeps the choice if delivery is not confirmed.
Use **Retry delivery** to send the same inbox message again.
A reply to the saved choice also confirms delivery.
The [Firstmate setup](review-a-decision.md#send-choices-to-firstmate) explains where that message goes.
Board actions and agent answers acquire an exclusive `write.lock` directory before reading the notes.
A writer replaces `notes.json` atomically, so readers see a complete file.
A concurrent writer fails without changing the file and can retry after the lock is released.
The `pending` command lists sent notes without answers.
It leaves out a choice whose Firstmate delivery is not confirmed.
The `answer` command still accepts a reply to that choice, and the reply confirms delivery.
The `wait` command waits for pending notes, and the `answer` command posts a reply.
A question is complete when its choice has an agent reply and any Firstmate delivery is confirmed.
The report is complete when every question and every sent note has an agent reply for that revision, and no choice still needs delivery.
Progress, sent notes, and replies land in [offline copies](#offline-copies) without any controls.

## Text

Text supports paragraphs, line breaks, emphasis, bold, lists, and code.
Put absolute HTTP or HTTPS source links in evidence records or `checks`, not in main text.
Other supporting fields, such as the research method, also accept these links and appear in **Evidence and checks**.
Raw HTML, images, and other Markdown constructs are not allowed.
Use code spans or blocks to quote markup as literal text.

## Diagrams

Each version 1 report requires a nonempty `diagrams` array beside its claims and evidence.
[Briefs](report-body.md#body-parts) require a diagram in the body and do not accept a records-level `diagrams` array.
Diagram records version with the report format, so they carry no separate version.
Each diagram names its ID, notation, source text, title, text description, and optional evidence links.
Set `notation` to `excalidraw` for the JSON text of a [supported Excalidraw scene](report-body.md#excalidraw-scenes).
Validation and publishing refuse Mermaid diagrams and ask for an Excalidraw scene.
The title names the diagram and the description carries the same point as the picture.
Both hold [text](#text), so a heading or image in either is refused.
Each evidence link names an evidence record in the same report.
Inline text fields such as subjects, option labels, and criteria hold only text and never diagrams.
The board shows report-level diagrams before the five main sections.
Each diagram is a titled figure with a description and markers for any evidence records.
Markers are numbered except for the Before and After records in a visual review.
Excalidraw diagrams shrink to fit the page width, offer a scene download, and link to the full-size SVG.
Stored Mermaid diagrams keep their natural width and scroll horizontally when they do not fit.
Each diagram, at report level or inside a brief body, is drawn to a sanitized SVG file beside the report.
Drawing happens when `manus render [dir]` runs and when `manus serve` starts.
The board reads report files and pictures at startup, so a report saved while it runs appears, with its pictures, after a restart.
The file name carries the report file stem, the diagram ID, and a hash of the diagram source and the converter version.
A diagram in the body uses its zero-based position, such as `body-1.0` for the first part of the second block.
A new converter version gives each picture a new name, so the next drawing step redraws it.
Each drawing step removes pictures that the report no longer names and pictures whose report file is gone.
A picture that cannot be removed is named in an error, and the drawn pictures stay.
The board draws with a pinned converter on the local machine and uses no network.
Active content and remote references leave the file during cleaning.
An Excalidraw scene outside the supported subset fails validation.
If a valid scene fails to draw, the report stays readable and names the render error.

### Stored Mermaid diagrams

The board, render command, and offline export still draw Mermaid diagrams in stored reports and briefs.
The board shows the source behind **Source**.
Flowchart, class, state, entity relationship, requirement, and kanban diagrams use the Mermaid hand-drawn look.
Sequence, C4, gantt, journey, pie, and git graph diagrams use the standard Mermaid look.
Mindmap and architecture-beta diagrams do not draw and show a named render error.
Cleaning keeps the shape geometry, arrowheads, label offsets, and inline PNG images such as the C4 person icon.
If Mermaid source does not parse, the report keeps its title, description, and source and names the render error.

## Offline copies

The export command writes the current revision of one report as a single HTML file.
The file inlines the board styles and each drawn picture, and carries the recorded answers.
It holds no scripts, forms, handlers, or external references.
Excalidraw pictures and their source downloads are included in the HTML file.
Wide pictures scroll horizontally at their natural size, with no separate full-size link.
Links to other reports become plain text, and a diagram with no picture keeps its title, description, and source.

## What validation checks

The CLI checks the shape and links within one file.
It does not open evidence, check whether a source supports a claim, or confirm that the report named in a decision exists.

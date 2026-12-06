---
kind: reference
---
# Pilot report bodies

manus accepts `.html` and `.report.json` briefs for the format pilot.
Both extensions place the same parts on the same report page.
Plain `.json` files still use the [version 1 format](file-format.md).
For authoring steps, see [Write a decision brief](write-a-brief.md).

## Records

Both formats require the [five section fields](file-format.md#reports) in addition to these JSON records:

| Field | Value |
| --- | --- |
| `schemaVersion`, `type` | `1`, `"brief"`. |
| `reportId`, `version` | Report ID and positive integer revision. |
| `reportedAt` | Optional UTC timestamp of when the revision was written, such as `2026-01-01T09:00:00Z`. |
| `taskId` | Optional Firstmate task ID that owns the revision, as described in [the report fields](file-format.md#reports). The board [sends choices to that task](review-a-decision.md#send-choices-to-firstmate). |
| `subject`, `scope`, `conclusion` | Short title, what the report covers, and the answer. |
| `author` | Actor with `kind` set to `"person"` or `"agent"`, and a `name`. |
| `nextStep` | `null` if no step remains, or an object with `action` and an actor as `owner`. |
| `limits` | Array of limits on the conclusion. |
| `claims`, `evidence` | Arrays of the [version 1 records](file-format.md#claims-and-evidence). |
| `checks` | Optional array of Markdown strings with verification steps. |
| `questions` | Array of records with `questionId`, `question`, at least two `options`, and `recommendation`. |

A claim has `claimId`, `kind`, `text`, `checkStatus`, and an array of `evidenceIds`.
Set `kind` to `observation`, `inference`, or `unknown`.
Set `checkStatus` to `checked`, `partially-checked`, or `not-checked`.
Checked and partially checked claims need at least one evidence ID.
An evidence record has `evidenceId`, `source`, `excerpt`, `artifactVersion`, `environment`, and a UTC timestamp as `observedAt`.
Set its `kind` to `artifact` or `run`.
A run also has `input`, `command`, `expectation` with `source` and `result`, `observedResult`, and `output`.
An option has `optionId`, `label`, and `result`.
A recommendation has `optionId` and `basis`.
IDs use letters, digits, dots, underscores, or hyphens, starting with a letter or digit.

A question is not an answer.
A recorded choice uses a [separate decision file](file-format.md#decisions) tied to the brief's exact revision.

## Body parts

The body opens with a nonempty `ul` or `ol` of decision theses, one sentence per item, with no paragraphs or sublists inside the items.
Each thesis has a key word or phrase in a nonempty `strong` part.
The validator names a breach of this rule **Context first**.
Every brief needs at least one Excalidraw diagram in the body.
The validator names a missing diagram **Visualization over text**.
On the board, the decision theses come first, followed by the first diagram in the body.
Moving that diagram leaves no heading-only section or caption-only figure behind.
Put a comparison table at the top level immediately after the opening diagram to show it before the five main sections.
Other body parts appear in source order under **Already done**.
Keep each paragraph or bullet to 35 words.

| Part | Allowed content |
| --- | --- |
| Body | Paragraphs, blocks below, `diagram`, `h2` headings, and `section`. |
| `section` | `h2` and `h3` headings, paragraphs, blocks below, and `diagram`. |
| `p`, `h2`, `h3` | Text and inline parts. |
| `blockquote` | Paragraphs. |
| `ul`, `ol` | `li` items with text, inline parts, paragraphs, or nested lists. |
| `pre` | `code` containing literal text. |
| `figure` | Paragraphs, code blocks, tables, `diagram`, and `figcaption` with text and inline parts. |
| `diagram` | Excalidraw scene JSON as text, with a title, a text description, and optional evidence links. No children. |
| `table` | `caption`, `thead` with one `tr` of `th` cells, then `tbody` with one or more `tr` rows of `td` cells of the same width. |
| `caption`, `th`, `td` | Text and inline parts. |
| Inline parts | `strong`, `em`, `code`, `br`, and `a`. |

Use one `href` on a link.
Wrap the words you want to cite in a `#evidence-ID` link, such as `The <a href="#evidence-timer-run">timer run</a> passed.`
The report keeps the words in the sentence and adds a numbered marker that opens the record in **Evidence and checks**.
Put the source URL in the evidence record or a verification step, not in the body.
Use `#question-ID` to link to a question.
Do not nest links.
No other attributes are allowed.
Scripts, styles, form controls, and images are outside the pilot vocabulary.
The board draws scenes as static SVGs with a title and text description.
On the board, an Excalidraw diagram shrinks to fit the page width and provides **View full size** and **Download .excalidraw**.
**Add review note** opens a note form for that diagram on the revision shown.
The offline export keeps the picture, description, and scene download without a network connection, and has no **View full size** link.
Write a diagram as `<diagram>` with `notation`, `title`, and `description` attributes and the source as its text.
Set `notation` to `excalidraw`.
Validation and publishing refuse Mermaid diagrams and ask for an Excalidraw scene.
[Stored Mermaid diagrams](file-format.md#stored-mermaid-diagrams) still draw.
Write `&amp;` for a literal ampersand and `&lt;` for a literal less-than sign in HTML source.
Name evidence records in an optional `evidence` attribute with IDs separated by spaces.
The matching JSON part holds the same fields and no children.

## Excalidraw scenes

The diagram source is a version 2 `.excalidraw` JSON object with `type` set to `"excalidraw"` and `version` set to `2`.
That scene version is separate from the report revision.
The [desk lamp timer brief](../examples/briefs/lamp-excalidraw.html) shows an Excalidraw scene in HTML.
In a JSON brief, use the same scene as a JSON-encoded `source` string.
See [how to revise an Excalidraw diagram](write-a-brief.md#add-or-revise-an-excalidraw-diagram) for the download and publish steps.

| Field or limit | Accepted values |
| --- | --- |
| Scene size | Up to 128 KiB in UTF-8, with 1 to 100 elements. |
| Elements | Rectangle, ellipse, diamond, text, arrow, and line. |
| Geometry | Finite coordinates from -10,000 to 10,000, widths and heights from 0 to 10,000, and 2 to 32 points per connector. |
| Text | Excalifont, set with `fontFamily: 5`. Sizes 8 to 96, and up to 500 UTF-16 code units per label. |
| Colors | Three-digit or six-digit hex colors, or `transparent`. |
| Bindings | Unique element IDs and matching links in both directions. A label can bind to a shape or arrow, and a connector endpoint can bind to a shape. |
| Scene data | A background color and grid settings are allowed. `files` must be empty or absent. |

Images, frames, freehand strokes, elbow arrows, embeds, element links, deleted elements, and unknown scene or element fields are not accepted.
The [scene schema](../src/excalidraw-scene.ts) defines the exact fields.
The server bundles Excalifont and removes active content and remote references from the rendered SVG.
For shapes with dark bound labels, rendered pictures replace dark hachure and cross-hatch fills with solid light tints.
The **Download .excalidraw** file keeps the original scene, including its hatching.
The board does not edit scenes.

## HTML source

Start with `---` on its own line, then write the JSON records object, then another `---` on its own line.
Write the body below that line.
The [export retry brief](../examples/briefs/export-retry.html) shows the records, the scene, and the parts that follow the scene.

Close each tag except `<br>`, quote links, and write `&lt;` for literal less-than signs.
The body reads `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`, and `&#39;`.
Write any other character itself: `manus validate` refuses other entities such as `&mdash;`.
Write `<br>` without a slash.
Indentation between block-only children does not appear on the page.

## JSON source

Write a JSON object with `records` and `body`.
The `records` object is identical to the HTML records object.
The `body` array contains parts in the same order as the HTML body.
A part is `{ "tag": "...", "children": [...] }` or `{ "text": "..." }`.
A link adds `"href"` and a `br` has an empty `children` array.
A diagram part has `"tag": "diagram"`, `"notation": "excalidraw"`, `title`, `description`, and `source`.
The [JSON desk lamp timer brief](../examples/briefs/lamp-timer.report.json) shows the body and its scene string.
A diagram part uses `evidenceIds` for optional evidence links and has no `children`.

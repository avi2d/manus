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
| `subject`, `scope`, `conclusion` | Short title, what the report covers, and the answer. |
| `author` | Actor with `kind` set to `"person"` or `"agent"`, and a `name`. |
| `nextStep` | `null` if no step remains, or an object with `action` and an actor as `owner`. |
| `limits` | Array of limits on the conclusion. |
| `claims`, `evidence` | Arrays of the [version 1 records](file-format.md#claims-and-evidence). |
| `questions` | Array of records with `questionId`, `question`, at least two `options`, and an optional `recommendation`. |

A claim has `claimId`, `kind`, `text`, `checkStatus`, and an array of `evidenceIds`.
Set `kind` to `observation`, `inference`, or `unknown`.
Set `checkStatus` to `checked`, `partially-checked`, or `not-checked`.
Checked and partially checked claims need at least one evidence ID.
An evidence record has `evidenceId`, `source`, `excerpt`, `artifactVersion`, `environment`, and a UTC timestamp as `observedAt`.
Set its `kind` to `artifact` or `run`.
A run also has `input`, `command`, `expectation` with `source` and `result`, `observedResult`, and `output`.
An option has `optionId`, `label`, and `result`.
A recommendation has `optionId` and `basis`.
If you omit the recommendation, the reviewer must choose an option for that question themselves.
IDs use letters, digits, dots, underscores, or hyphens, starting with a letter or digit.

A question is not an answer.
A recorded choice uses a [separate decision file](file-format.md#decisions) tied to the brief's exact revision.

## Body parts

The body opens with a nonempty `ul` or `ol` of decision theses, one sentence per item, with no paragraphs or sublists inside the items.
Each thesis has a key word or phrase in a nonempty `strong` part.
The validator names a breach of this rule **Context first**.
Every brief needs at least one Mermaid diagram in the body.
The validator names a missing diagram **Visualization over text**.
On the board, the decision theses come first, followed by the first diagram in the body.
Moving that diagram leaves no heading-only section or caption-only figure behind.
Other body parts appear in source order after the conclusion.

| Part | Allowed content |
| --- | --- |
| Body | Paragraphs, blocks below, `diagram`, `h2` headings, and `section`. |
| `section` | `h2` and `h3` headings, paragraphs, blocks below, and `diagram`. |
| `p`, `h2`, `h3` | Text and inline parts. |
| `blockquote` | Paragraphs. |
| `ul`, `ol` | `li` items with text, inline parts, paragraphs, or nested lists. |
| `pre` | `code` containing literal text. |
| `figure` | Paragraphs, code blocks, tables, `diagram`, and `figcaption` with text and inline parts. |
| `diagram` | Mermaid source as text with a title, a text description, and optional evidence links. No children. |
| `table` | `caption`, `thead` with one `tr` of `th` cells, then `tbody` with one or more `tr` rows of `td` cells of the same width. |
| `caption`, `th`, `td` | Text and inline parts. |
| Inline parts | `strong`, `em`, `code`, `br`, and `a`. |

Use one `href` on a link.
It accepts an absolute HTTP or HTTPS URL without credentials, `#evidence-ID`, or `#question-ID`.
Do not nest links.
No other attributes are allowed.
Scripts, styles, form controls, and images are outside the pilot vocabulary.
The board draws a diagram as a picture with its title and text description, and keeps the Mermaid source behind a Source disclosure.
Write a diagram as `<diagram>` with `notation`, `title`, and `description` attributes and the source as its text.
Write `&lt;` for a literal `<` in the source, as in a Mermaid `<<interface>>` stereotype.
Name evidence records in an optional `evidence` attribute with IDs separated by spaces.
The matching JSON part holds the same fields and no children.

## HTML source

Start with `---` on its own line, then write the JSON records object, then another `---` on its own line.
Write the body below that line.

```html
---
{"Goal and expected result":"Check the desk timer.","Current situation and facts":"The timer turns the lamp off.","Already done":"One timer cycle was observed.","Constraints and inputs":"Only the window desk was checked.","Clear ask":"For information, nothing to decide.","schemaVersion":1,"type":"brief","reportId":"lamp","version":1,"subject":"Desk light","scope":"Window desk","conclusion":"Keep the lamp.","author":{"kind":"agent","name":"Desk agent"},"nextStep":null,"limits":[],"claims":[],"evidence":[],"questions":[]}
---
<ul><li>The <strong>timer</strong> switches the lamp off.</li></ul>
<diagram notation="mermaid" title="Lamp timer" description="The timer switches the lamp off.">flowchart LR; Timer -->|switches off| Lamp</diagram>
<section>
  <h2>What we checked</h2>
  <p>The switch works after restart.</p>
</section>
```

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

```json
{
  "records": {"Goal and expected result":"Check the desk timer.","Current situation and facts":"The timer turns the lamp off.","Already done":"One timer cycle was observed.","Constraints and inputs":"Only the window desk was checked.","Clear ask":"For information, nothing to decide.","schemaVersion":1,"type":"brief","reportId":"lamp","version":1,"reportedAt":"2026-01-01T09:00:00Z","subject":"Desk light","scope":"Window desk","conclusion":"Keep the lamp.","author":{"kind":"agent","name":"Desk agent"},"nextStep":null,"limits":[],"claims":[],"evidence":[],"questions":[]},
  "body": [
    {"tag":"ul","children":[{"tag":"li","children":[{"text":"The "},{"tag":"strong","children":[{"text":"timer"}]},{"text":" switches the lamp off."}]}]},
    {"tag":"diagram","notation":"mermaid","title":"Lamp timer","description":"The timer switches the lamp off.","source":"flowchart LR; Timer -->|switches off| Lamp"},
    {"tag":"section","children":[
      {"tag":"h2","children":[{"text":"What we checked"}]},
      {"tag":"p","children":[{"text":"The switch works after restart."}]}
    ]}
  ]
}
```

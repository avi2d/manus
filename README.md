# manus

manus gives coding agents one file format for reports and decisions.
The validator checks that reports link claims to evidence and that decisions name one report revision.
Open the local board to read reports, follow evidence links, and see recorded decisions.

## Before you begin

- Install the Bun version pinned in [`.bun-version`](.bun-version).

## Install

To install manus, run this command from the repository root:

```sh
bun install --frozen-lockfile
```

## Write a report

Run `bun src/cli.ts guide` for the authoring guide.
Pass a topic such as `bun src/cli.ts guide comparison` to read one playbook.
The [pilot report body format](docs/report-body.md) describes the experimental HTML and JSON parts.

## Validate a file

Pass a report or decision file to the validator:

```sh
bun src/cli.ts validate examples/research.json
```

The CLI prints `Valid` and exits with code 0 if the file passes.
It prints errors to standard error and exits with code 1 if it cannot read or validate the file.
Each error starts with a path such as `$.claims[0].evidenceIds[0]`.
The root path is `$`.
Errors in pilot report bodies name a line and a fix.

## Open the local board

Start the board from the repository root:

```sh
bun src/cli.ts serve
```

Open the URL the command prints.
The board lists reports under Active and Inactive.
A report is inactive when it is superseded by a later revision or has no next step.
A recorded decision also makes a revision inactive when the report is an option choice or names a person as its next owner.
Other reports stay active while they have a next step or remaining work.
Each report revision has its own URL.
Recorded decisions appear on the revision they refer to and cannot be changed from the board.

To read your own report and decision files, pass their directory:

```sh
bun src/cli.ts serve ./reports
```

The server reads the directory's `.json`, `.report.json`, and `.html` files at startup.
If a file fails validation or a decision names a missing report revision, the server prints an error and stops.
Restart the server after you change a file.
The server listens only on IPv4 loopback.
The default port is 3000.
If it is in use, pass `--port 0` to choose a free port.

## Answer review notes

Each revision shows a review notes section on the board.
Write a note against a section, a table row, a diagram, or a question.
The note stays a draft until you press Send, and drafts persist across reloads.
A failed send keeps the draft and names the error.
A retry with the same send key delivers the note once.
The receipt shows when manus accepted the send and when the agent answered.
An answer to a decision note lands only when the stored options still match the revision shown.
Drafts live in a `.manus-notes` directory beside the reports.
See [review note storage](docs/file-format.md#review-notes) for persistence details.
Run these commands from the repository root against your reports directory:

```sh
bun src/cli.ts notes pending ./reports
bun src/cli.ts notes answer ./reports --note <id> --text <answer> [--select <optionId>]
```

## Draw the diagrams

Save a report with diagrams, then draw its pictures:

```sh
bun src/cli.ts render ./reports
```

The command reads the directory reports, briefs included, and writes one sanitized SVG per diagram beside the report that names it.
The file name carries the report file, the diagram ID, and a hash of the diagram source and the converter version.
A second run reuses pictures whose source and converter did not change, and removes pictures no report names.
The board runs the same step at startup and serves each picture with its figure.
Restart the board to show a report saved while it runs.
A diagram whose source does not parse keeps its title, description, and source on the page with a named error.
The command then names the file and diagram, and exits with code 1.

## Keep an offline copy

Write the current revision of a report into one self-contained HTML file:

```sh
bun src/cli.ts export csv-export ./reports --out ./copy.html
```

The file carries the board styles, each drawn picture, the recorded answers, and any report links as plain text.
Sent review notes and their agent answers land in the file without any controls.
It opens from disk with no server and requests nothing from the network.
The command draws missing pictures first, so drawing needs no separate step.
Write the copy outside the reports directory.
The command refuses an `.html` or `.json` output there, because the board would read it as a report.

## Run the tests

```sh
bun run test
```

## Where things are

| Path | What it holds |
| --- | --- |
| [`src/schema.ts`](src/schema.ts) | Effect schemas and decoders for reports and decision records. |
| [`src/serve.ts`](src/serve.ts) | The local board server. |
| [`src/publish.ts`](src/publish.ts) | The `publish` command that adds one report revision to a reports directory. |
| [`src/notes.ts`](src/notes.ts) | Review note drafts, sends, receipts, and answers. |
| [`src/note-targets.ts`](src/note-targets.ts) | Note targets and their checks against a revision. |
| [`src/notes-view.tsx`](src/notes-view.tsx) | Review notes section of a report page. |
| [`src/notes-cli.ts`](src/notes-cli.ts) | Agent fetch and answer commands for sent notes. |
| [`examples/`](examples/) | Russian examples of all five report types, a second option-choice report, and a decision record, all with invented data. |
| [`tests/`](tests/) | Tests. |

## Troubleshooting

### Cannot lock the notes

Another board action or agent answer may be writing the notes.
Retry after that writer finishes.
A terminated writer can leave `.manus-notes/write.lock` behind.
If the error persists, stop every board server and notes command using that reports directory.
Remove its `.manus-notes/write.lock` directory, then restart the board and retry.

## Related topics

- [Send a decision from a local report](docs/review-a-decision.md)
- [Version 1 file format](docs/file-format.md)

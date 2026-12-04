---
kind: how-to
---
# Send a decision from a local report

Use one reports directory for the board, the agent's commands, and the notes they exchange.
Run the commands from the manus repository root.

## Publish the report

Prepare a report with a question, options, and a recommendation in the [brief format](report-body.md).
Set `nextStep` to the choice you need from the reviewer.
To try the loop with an existing report, use the quota-reset fixture:

```sh
bun src/cli.ts publish tests/fixtures/malformed-quota-resets.html ./reports
bun src/cli.ts serve ./reports --port 0
```

`publish` creates the reports directory if needed and copies the validated file without changing its contents.
On success it prints one JSON object with `reportId`, `version`, the absolute file `path`, and the board-relative `url` for that revision.
It refuses an existing revision, even when the file name is different.
To change the report, raise its `version` and publish the new file.
If the board is already running, restart it to load the new revision.
Join the `url` from `publish` to the loopback base URL from `serve` to open the revision.

## Send the choice

To send all recommended choices at once, press **Do all as recommended**.
The board skips questions with a choice already sent or a saved decision draft not sent yet, and lists them under **Skipped**.
Send or discard those drafts yourself.
No draft is saved for a choice sent this way.

To send questions one at a time:

1. Under **Question**, pick an option.
   Add a note if the agent needs your reason.
1. Press **Save decision draft**.
   The board takes you to **Review notes**, but the agent cannot read the draft.
1. Check the choice in the draft and press **Send**.
   If Send fails, the draft stays and you can retry from the same card.
   If a Send succeeds but you miss the response, retrying that draft cannot deliver it twice.

After Send, the question shows **Sent** with your choice instead of the option form.
You can send one choice per question on each revision.
This includes drafts saved in another tab.
To change your mind, send a text note against the question with no proposed selection.

## Read the choice and write the reply

To wait for a sent note without checking by hand, run:

```sh
bun src/cli.ts notes wait ./reports --report malformed-quota-resets --timeout 60
```

Omit `--report` to wait for notes from any report in the directory.
The timeout is in seconds, from 1 to 3600, and defaults to 30.
The command prints a JSON array as soon as notes are pending and prints `[]` if the wait expires.
To list pending notes without waiting, run `bun src/cli.ts notes pending ./reports`.
For a decision, match `reportId`, `version`, and `questionId` before using `selectedOptionId` as the person's choice.
A text-only note can target the same question without making another choice.
`text` holds any accompanying note.
Use the matching `noteId` to post a reply:

```sh
bun src/cli.ts notes answer ./reports --note <noteId> --text "Received your choice."
```

The command prints a JSON receipt with `noteId`, `acceptedAt`, and `answeredAt`.
The note no longer appears in `notes pending`.
Reload the report to see the reply and the number of questions the agent has answered.
When every question has a sent choice and the agent has replied to every note sent on the revision, the report and board show **Completed**.
A note sent after that, such as a change of mind, keeps the report open until the agent replies.
The report shows the choices as made by the local reviewer because the board does not ask reviewers to sign in.
The choices and replies do not write a separate decision record or carry out the choices.

## Keep an offline copy

Export the latest revision with its progress, sent notes, and replies:

```sh
bun src/cli.ts export malformed-quota-resets ./reports --out ./quota-review.html
```

Open `quota-review.html` from disk.
It has no review controls and makes no network requests.

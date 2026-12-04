---
kind: how-to
---
# Open the local board

Run the commands from the repository root.

1. Start the board:

   ```sh
   bun src/cli.ts serve
   ```

   To read your own report and decision files, pass their directory:

   ```sh
   bun src/cli.ts serve ./reports
   ```

   To see a brief with decision theses and a diagram, run:

   ```sh
   bun src/cli.ts serve ./examples/briefs
   ```

2. Open the URL the command prints.
   The board lists reports under Active and Inactive.
   Each report revision has its own URL.
   A row shows the revision's `reportedAt` date and time in UTC, when the file records one.

## What the board shows

A report is inactive when it is superseded by a later revision, has no next step, or is [complete](review-a-decision.md#read-the-choice-and-write-the-reply).
A recorded decision also makes a revision inactive when the report is an option choice or names a person as its next owner.
Other reports stay active while they have a next step or remaining work.
Recorded decisions appear on the revision they refer to and cannot be changed from the board.

## What the server reads

The server reads the directory's `.json`, `.report.json`, and `.html` files at startup.
If a file fails validation or a decision names a missing report revision, the server prints an error and stops.
Restart the server after you change a file.
The server listens only on IPv4 loopback.
The default port is 3000.
If it is in use, pass `--port 0` to choose a free port.

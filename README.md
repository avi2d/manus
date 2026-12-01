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

## Validate a file

Pass a JSON report or decision file to the validator:

```sh
bun src/cli.ts validate examples/research.json
```

The CLI prints `Valid` and exits with code 0 if the file passes.
It prints errors to standard error and exits with code 1 if it cannot read or validate the file.
Each error starts with a path such as `$.claims[0].evidenceIds[0]`.
The root path is `$`.

## Open the local board

Start the board from the repository root:

```sh
bun src/cli.ts serve
```

Open the URL the command prints.
The board groups the examples into active and inactive reports.
Each report revision has its own URL.
Recorded decisions appear on the revision they refer to and cannot be changed from the board.

To read your own report and decision files, pass their directory:

```sh
bun src/cli.ts serve ./reports
```

The server reads the directory's `.json` files at startup.
If a file fails validation or a decision names a missing report revision, the server prints an error and stops.
Restart the server after you change a file.
The server listens only on IPv4 loopback.
If the default port is in use, pass `--port 0` to choose a free port.

## Run the tests

```sh
bun run test
```

## Where things are

| Path | What it holds |
| --- | --- |
| [`src/schema.ts`](src/schema.ts) | Effect schemas and decoders for reports and decision records. |
| [`examples/`](examples/) | Russian examples of all five report types and a decision record, all with invented data. |
| [`tests/`](tests/) | Tests. |

## Related topics

- [Version 1 file format](docs/file-format.md)

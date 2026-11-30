# manus

manus gives coding agents one file format for reports and decisions.
The validator checks that reports link claims to evidence and that decisions name one report revision.
This repository contains the schema and a local CLI.

## Before you begin

Install Bun.
The `packageManager` field in [package.json](package.json) pins the version CI uses.

## Install

From the repository root, install dependencies:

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

## Run the tests

```sh
bun test
```

## Where things are

| Path | What it holds |
| --- | --- |
| [`src/schema.ts`](src/schema.ts) | Effect schemas and decoders for reports and decision records. |
| [`examples/`](examples/) | Five Russian reports and a decision record, all with invented data. |
| [`test/`](test/) | Tests. |

## Related topics

- [Version 1 file format](docs/file-format.md)

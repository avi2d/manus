import { expect, test } from "bun:test";
import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { Effect, FileSystem, Path, PlatformError, Result } from "effect";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import research from "../../examples/research.json";
import {
  createDraft, deliverDraft, emptyNotes, loadNotes, updateNotes, type NotesFile,
} from "../../src/notes.ts";
import { decodeDocumentJson } from "../../src/schema.ts";

const fixtureReport = Effect.gen(function* () {
  const report = yield* decodeDocumentJson(JSON.stringify(research));
  if (report.type === "decision") throw new Error("Expected report.");
  return report;
});

const fixtureStore = Effect.gen(function* () {
  const report = yield* fixtureReport;
  const created = createDraft(emptyNotes(), report, {
    draftId: "draft", idempotencyKey: "send-key", reportId: report.reportId, version: report.version,
    target: { kind: "section", sectionId: "evidence" }, text: "Keep this draft.",
    createdAt: "2026-01-01T09:00:00Z",
  });
  if ("error" in created) throw new Error(created.error);
  return created.store;
});

const fixtureReportValue = Effect.runSync(fixtureReport);

function runStore<A, E>(program: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) {
  return Effect.runPromise(program.pipe(Effect.provide([BunFileSystem.layer, BunPath.layer])));
}

test("publishes complete notes instead of exposing a truncated file to readers", async () => {
  const directory = mkdtempSync(join(process.cwd(), ".notes-test-"));
  try {
    await runStore(Effect.gen(function* () {
      const first = yield* fixtureStore;
      yield* updateNotes(directory, () => ({ store: first }));
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const note = first.notes["draft"];
      if (note?.state !== "draft") throw new Error("Expected draft.");
      const second: NotesFile = { notes: { ...first.notes, other: { ...note, draftId: "other" } } };
      let writes = 0;
      const observed = {
        ...fs,
        writeFileString: (file: string, data: string) => Effect.gen(function* () {
          writes += 1;
          yield* fs.writeFileString(file, data.slice(0, Math.floor(data.length / 2)));
          expect(yield* loadNotes(directory)).toEqual(first);
          yield* fs.writeFileString(file, data);
        }).pipe(
          Effect.mapError((cause) => PlatformError.systemError({
            _tag: "Unknown", module: "FileSystem", method: "writeFileString", description: String(cause),
          })),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        ),
      } satisfies FileSystem.FileSystem;
      yield* updateNotes(directory, () => ({ store: second })).pipe(
        Effect.provideService(FileSystem.FileSystem, observed),
      );
      expect(writes).toBe(1);
      expect(yield* loadNotes(directory)).toEqual(second);
    }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects a competing writer before reading instead of overwriting its accepted update", async () => {
  const directory = mkdtempSync(join(process.cwd(), ".notes-test-"));
  try {
    await runStore(Effect.gen(function* () {
      const first = yield* fixtureStore;
      yield* updateNotes(directory, () => ({ store: first }));
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      let competingReads = 0;
      let publications = 0;
      const observed = {
        ...fs,
        rename: (from: string, to: string) => Effect.gen(function* () {
          publications += 1;
          const competing = yield* Effect.result(updateNotes(directory, () => {
            competingReads += 1;
            return { store: emptyNotes() };
          }).pipe(Effect.provideService(FileSystem.FileSystem, fs)));
          expect(Result.isFailure(competing)).toBe(true);
          expect(competingReads).toBe(0);
          expect(yield* loadNotes(directory)).toEqual(first);
          yield* fs.rename(from, to);
        }).pipe(
          Effect.mapError((cause) => PlatformError.systemError({
            _tag: "Unknown", module: "FileSystem", method: "rename", description: String(cause),
          })),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        ),
      } satisfies FileSystem.FileSystem;
      yield* updateNotes(directory, (store) =>
        deliverDraft(store, fixtureReportValue, "draft", "send-key", "2026-01-01T09:01:00Z", false)).pipe(
        Effect.provideService(FileSystem.FileSystem, observed),
      );
      expect(publications).toBe(1);
      const stored = yield* loadNotes(directory);
      expect(stored.notes["draft"]?.state).toBe("sent");
      yield* updateNotes(directory, (store) => ({ store }));
      expect(yield* loadNotes(directory)).toEqual(stored);
    }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("keeps the persisted draft and releases the lock when publication fails instead of losing the send", async () => {
  const directory = mkdtempSync(join(process.cwd(), ".notes-test-"));
  try {
    await runStore(Effect.gen(function* () {
      const first = yield* fixtureStore;
      yield* updateNotes(directory, () => ({ store: first }));
      const fs = yield* FileSystem.FileSystem;
      let publications = 0;
      const failing = {
        ...fs,
        rename: () => {
          publications += 1;
          return Effect.fail(PlatformError.systemError({
            _tag: "Unknown", module: "FileSystem", method: "rename", description: "Forced publication failure",
          }));
        },
      } satisfies FileSystem.FileSystem;
      const failed = yield* Effect.result(updateNotes(directory, (store) =>
        deliverDraft(store, fixtureReportValue, "draft", "send-key", "2026-01-01T09:01:00Z", false)).pipe(
        Effect.provideService(FileSystem.FileSystem, failing),
      ));
      expect(publications).toBe(1);
      expect(Result.isFailure(failed)).toBe(true);
      expect(yield* loadNotes(directory)).toEqual(first);
      const retried = yield* updateNotes(directory, (store) =>
        deliverDraft(store, fixtureReportValue, "draft", "send-key", "2026-01-01T09:02:00Z", false));
      expect(retried.notes["draft"]?.state).toBe("sent");
    }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("derives retries from the sent note instead of trusting a stale key index", async () => {
  const directory = mkdtempSync(join(process.cwd(), ".notes-test-"));
  try {
    await runStore(Effect.gen(function* () {
      const first = yield* fixtureStore;
      const sent = deliverDraft(first, fixtureReportValue, "draft", "send-key", "2026-01-01T09:01:00Z", false);
      if ("error" in sent) throw new Error(sent.error);
      yield* updateNotes(directory, () => sent);
      writeFileSync(join(directory, ".manus-notes", "notes.json"),
        JSON.stringify({ ...sent.store, keys: { draft: "stale-key" } }));
      const replayed = yield* updateNotes(directory, (store) =>
        deliverDraft(store, fixtureReportValue, "draft", "send-key", "2026-01-01T09:02:00Z", false));
      expect(replayed).toEqual(sent.store);
      expect(yield* loadNotes(directory)).toEqual(sent.store);
    }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


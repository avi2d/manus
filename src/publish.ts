import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Path, Schema } from "effect";
import { reportUrl } from "./board.ts";
import { isReportFile, loadBoard, readDocument } from "./serve.ts";

const usage = "Usage: manus publish <file> <dir>";

class PublishError extends Schema.TaggedError<PublishError>()("PublishError", { message: Schema.String }) {}

function reportSuffix(file: string): string {
  if (file.endsWith(".report.json")) return ".report.json";
  if (file.endsWith(".html")) return ".html";
  return ".json";
}

const publish = Effect.fnUntraced(function*(file: string, directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const source = yield* fs.readFileString(file);
  const report = yield* readDocument(file, source);
  if (report.type === "decision") {
    return yield* new PublishError({ message: "Publish a report, not a decision record." });
  }

  const url = reportUrl(report);
  const destination = path.resolve(directory, report.reportId + "-v" + report.version + reportSuffix(file));
  yield* fs.makeDirectory(directory, { recursive: true });
  const lock = path.join(directory, ".manus-publish.lock");
  yield* Effect.acquireRelease(
    fs.makeDirectory(lock).pipe(
      Effect.mapError((cause) => new PublishError({ message: "Cannot lock the reports: " + cause.message })),
    ),
    () => fs.remove(lock, { recursive: true }).pipe(
      Effect.catch((cause) => Console.error("Cannot clear the publish lock: " + cause.message)),
    ),
  );

  const { board } = yield* loadBoard(directory);
  if (board.has(url)) {
    return yield* new PublishError({ message: "Report revision already exists: " + url + ". Publish a new version." });
  }
  const staged = path.join(lock, "report");
  yield* fs.writeFileString(staged, source);
  // A rename could overwrite a report that another writer just added.
  yield* fs.link(staged, destination);
  return { reportId: report.reportId, version: report.version, path: destination, url };
});

export const runPublish = Effect.fnUntraced(function*(args: readonly string[]) {
  const [file, directory, extra] = args;
  if (!file || !directory || file.startsWith("-") || directory.startsWith("-") || extra !== undefined) {
    yield* Console.error(usage);
    return 2;
  }
  if (!isReportFile(file)) {
    yield* Console.error("Cannot publish: use a .json, .report.json, or .html report.");
    return 1;
  }
  return yield* publish(file, directory).pipe(
    Effect.scoped,
    Effect.provide([BunFileSystem.layer, BunPath.layer]),
    Effect.flatMap((published) => Console.log(JSON.stringify(published)).pipe(Effect.as(0))),
    Effect.catch((error) => Console.error("Cannot publish: " + error.message).pipe(Effect.as(1))),
  );
});

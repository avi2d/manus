import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { Effect, FileSystem, Path, Schema } from "effect";

class StylesError extends Schema.TaggedError<StylesError>()("StylesError", {
  message: Schema.String,
}) {}

export const buildStyles = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filename = yield* path.fromFileUrl(new URL("./board.css", import.meta.url));
  const source = yield* fs.readFileString(filename);
  return yield* Effect.tryPromise({
    try: () => compile(source, { base: path.dirname(filename), onDependency: () => {} }).then((compiler) =>
      compiler.build(new Scanner({ sources: compiler.sources }).scan())),
    catch: (cause) => new StylesError({ message: String(cause) }),
  });
});

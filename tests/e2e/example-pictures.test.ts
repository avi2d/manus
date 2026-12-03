import { expect, test } from "bun:test";

test("ignores generated example pictures instead of hiding authored diagrams or leaving build output untracked", () => {
  for (const path of ["examples/status.diagram.timer.0123456789abcdef.svg", "examples/briefs/export-retry.diagram.body-1.0123456789abcdef.svg"]) {
    expect(Bun.spawnSync(["git", "check-ignore", "--quiet", "--no-index", path]).exitCode).toBe(0);
  }
  expect(Bun.spawnSync(["git", "check-ignore", "--quiet", "--no-index", "examples/authored.svg"]).exitCode).toBe(1);
});

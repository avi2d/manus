import { expect } from "bun:test";
import { fileURLToPath } from "node:url";

export const cli = fileURLToPath(new URL("../../../src/cli.ts", import.meta.url));

export function startBoard(
  directory: string,
  env?: NodeJS.ProcessEnv,
): Bun.Subprocess<"ignore", "pipe", "pipe"> {
  return Bun.spawn([process.execPath, cli, "serve", directory, "--port", "0"], { stdout: "pipe", stderr: "pipe", ...(env ? { env } : {}) });
}

async function firstLine(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("The board exited without printing its URL.");
      text += decoder.decode(chunk.value, { stream: true });
      const newline = text.indexOf("\n");
      if (newline >= 0) return text.slice(0, newline);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function withBoard<T>(
  directory: string,
  check: (base: URL) => Promise<T>,
  env?: NodeJS.ProcessEnv,
): Promise<T> {
  const server = startBoard(directory, env);
  try {
    const base = new URL(await firstLine(server.stdout));
    expect(base.hostname).toBe("127.0.0.1");
    return await check(base);
  } finally {
    server.kill();
    await server.exited;
  }
}

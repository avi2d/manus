import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import choice from "../../examples/option-choice.json";
import decision from "../../examples/decision.json";
import research from "../../examples/research.json";

const cli = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
const examples = fileURLToPath(new URL("../../examples/", import.meta.url));

function startBoard(directory: string) {
  return Bun.spawn([process.execPath, cli, "serve", directory, "--port", "0"], { stdout: "pipe", stderr: "pipe" });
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

async function withBoard<T>(directory: string, check: (base: URL) => Promise<T>): Promise<T> {
  const server = startBoard(directory);
  try {
    const base = new URL(await firstLine(server.stdout));
    expect(base.hostname).toBe("127.0.0.1");
    return await check(base);
  } finally {
    server.kill();
    await server.exited;
  }
}

async function html(base: URL, path: string): Promise<string> {
  const response = await fetch(new URL(path, base));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toStartWith("text/html");
  return response.text();
}

function boardList(page: string, id: string): string {
  const section = page.match(new RegExp(`<section aria-labelledby="${id}"[^>]*>([\\s\\S]*?)</section>`))?.[1];
  if (!section) throw new Error(`Missing board list: ${id}`);
  return section;
}

const reportSections = [
  ["/reports/csv-export/1", "Question", "Method", "Findings", "Negative results", "Assumptions",
    "What was not checked", "Source of expectation", "18 строк данных без заголовка", 'href="#evidence-export-run"',
    'id="evidence-export-run"'],
  ["/reports/csv-retry/1", "Compare options", "Оставить повтор вручную", "Добавить кнопку повтора",
    "Reversibility", "Выбранный фильтр", "Изменение интерфейса", "Recommendation", "Recorded decisions",
    "Decided by", "Selected option", "Кнопку легко убрать в следующем выпуске"],
  ["/reports/empty-list-review/1", "Commit SHA", "0123456789abcdef0123456789abcdef01234567", "Change",
    "Required checks", "Passed", "Not run", "перед запросом согласования", "Risk", "Rollback"],
  ["/reports/invoice-fixture/1", "What changed", 'href="#claim-empty-data"', "Remaining steps", "Check",
    "Waiting on", "No reply needed.", "Unknowns", "First check"],
  ["/reports/invoice-card/1", "Shared input", "Firefox 140", "320 × 700 CSS px", ">Before</h3>",
    ">After</h3>", 'href="#evidence-card-before"', 'href="#evidence-card-after"', "Location", "Text alternative",
    "Verdict", "Changes requested"],
] as const;

test("lists active and complete reports separately instead of treating every example as active", async () => {
  await withBoard(examples, async (base) => {
    const page = await html(base, "/");
    const active = boardList(page, "active");
    const inactive = boardList(page, "inactive");
    expect(page).toContain('<html lang="en">');
    expect(active).toContain(">Active</h2>");
    expect(inactive).toContain(">Inactive</h2>");
    for (const [path] of reportSections) {
      const completed = path === "/reports/csv-retry/1";
      expect(completed ? inactive : active).toContain(`href="${path}"`);
      expect(completed ? active : inactive).not.toContain(`href="${path}"`);
    }
    expect(active).toContain('href="/reports/retry-release/1"');
    expect(active).toContain("Needs your decision");
    expect(active).toContain("Включить ли повторную загрузку CSV в следующий выпуск?");
    expect(inactive).not.toContain('href="/reports/retry-release/1"');
    expect(active.indexOf('href="/reports/retry-release/1"')).toBeLessThan(active.indexOf('href="/reports/csv-export/1"'));
    expect(active).toContain("Открыть пустой список при ширине 320 пикселей CSS.");
    expect(inactive).toContain("Selected: Добавить кнопку повтора");
  });
});

test("renders each report's required parts instead of showing only a generic summary", async () => {
  await withBoard(examples, async (base) => {
    for (const [path, ...expected] of reportSections) {
      const page = await html(base, path);
      for (const text of [
        "Version 1", "Conclusion", "Key evidence", "Claims", "Evidence",
        "Limits", "Next step", ...expected,
      ]) {
        expect(page).toContain(text);
      }
      expect(page).not.toContain("<form");
    }
  });
});

test("keeps an old URL and its recorded decision instead of moving approval to a new revision", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    writeFileSync(join(directory, "first.json"), JSON.stringify(choice));
    writeFileSync(join(directory, "second.json"), JSON.stringify({
      ...choice, version: 2, nextStepOwner: { kind: "person", name: "Release owner" },
    }));
    writeFileSync(join(directory, "decision.json"), JSON.stringify(decision));
    await withBoard(directory, async (base) => {
      const index = await html(base, "/");
      const older = "/reports/csv-retry/1";
      const newer = "/reports/csv-retry/2";
      expect(boardList(index, "active")).toContain(`href="${newer}"`);
      expect(boardList(index, "inactive")).toContain(`href="${older}"`);
      const first = await html(base, older);
      expect(first).toContain("Superseded");
      expect(first).toContain(`href="${newer}"`);
      expect(first).toContain("Recorded decisions");
      expect(await html(base, newer)).not.toContain("Recorded decisions");
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("escapes HTML written as literal text instead of turning it into elements", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify({
      ...research, conclusion: "Input: `<b>` and &lt;mark&gt;. **Result checked.**",
    }));
    await withBoard(directory, async (base) => {
      const page = await html(base, "/reports/csv-export/1");
      expect(page).toContain("<p>Input: <code>&lt;b&gt;</code> and &lt;mark&gt;. <strong>Result checked.</strong></p>");
      expect(page).not.toContain("<b>");
      expect(page).not.toContain("<mark>");
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("uses the assigned owner instead of presenting a research exclusion as the next step", async () => {
  await withBoard(examples, async (base) => {
    const page = await html(base, "/reports/csv-export/1");
    const nextStep = page.split('id="next-step"')[1]?.split('id="details"')[0];
    expect(nextStep).toContain("Агент проверки");
    expect(nextStep).not.toContain("Повторное скачивание после обрыва сети.");
  });
});

test("accepts a loopback alias without accepting an unrelated Host header", async () => {
  await withBoard(examples, async (base) => {
    const local = await fetch(base, { headers: { Host: `example.localhost:${base.port}` } });
    expect(local.status).toBe(200);
    expect(await local.text()).toContain(">Reports</h1>");
    const unrelated = await fetch(base, { headers: { Host: "example.com" } });
    expect(unrelated.status).toBe(403);
    expect(await unrelated.text()).toBe("Not a local host");
  });
});

test("names a decision and its missing revision instead of dropping the record", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify({ ...choice, version: 2 }));
    writeFileSync(join(directory, "decision.json"), JSON.stringify(decision));
    const server = startBoard(directory);
    const [code, stdout, stderr] = await Promise.all([
      server.exited, new Response(server.stdout).text(), new Response(server.stderr).text(),
    ]);
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("Decision csv-retry-choice refers to missing report revision /reports/csv-retry/1");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("refuses raw HTML in a report instead of serving an undecoded file", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify({ ...research, conclusion: "<mark>Result</mark>" }));
    const server = startBoard(directory);
    const [code, stdout, stderr] = await Promise.all([
      server.exited, new Response(server.stdout).text(), new Response(server.stderr).text(),
    ]);
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("Raw HTML is not allowed");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

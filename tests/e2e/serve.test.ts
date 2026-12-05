import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import choice from "../../examples/option-choice.json";
import decision from "../../examples/decision.json";
import research from "../../examples/research.json";
import review from "../../examples/review.json";
import status from "../../examples/status.json";
import visualReview from "../../examples/visual-review.json";

import { lampOutline, lampContext, lampContextHtml, lampDiagramPart, lampDiagramHtml } from "../fixtures/lamp-brief.ts";
import { startBoard, withBoard } from "./support/board.ts";
const examples = fileURLToPath(new URL("../../examples/", import.meta.url));

function withoutDiagramFileNames(page: string): string {
  return page.replace(/\/diagrams\/[^"]+\.svg/g, "/diagrams/diagram.svg");
}

async function html(base: URL, path: string): Promise<string> {
  const response = await fetch(new URL(path, base));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toStartWith("text/html");
  return response.text();
}

test("renders the same checked body from HTML and rich JSON and completes a decided step instead of still waiting on the person", async () => {
  const htmlDirectory = mkdtempSync(join(tmpdir(), "manus-html-"));
  const jsonDirectory = mkdtempSync(join(tmpdir(), "manus-json-"));
  try {
    const records = {
      schemaVersion: 1,
      type: "brief",
      reportId: "desk-light",
      version: 1,
      subject: "Desk light",
      ...lampOutline,
      scope: "Window desk",
      conclusion: "Keep the lamp.",
      author: { kind: "agent", name: "Desk agent" },
      reportedAt: "2026-01-01T09:00:00Z",
      nextStep: { action: "Order one spare bulb.", owner: { kind: "person", name: "Room owner" } },
      limits: [],
      claims: [],
      evidence: [],
      questions: [],
    };
    const body = [lampContext, lampDiagramPart, {
      tag: "pre",
      children: [{ tag: "code", children: [{ text: "<script>Example only</script>" }] }],
    }];
    const source = `---\n${JSON.stringify(records)}\n---\n${lampContextHtml}\n${lampDiagramHtml}\n<pre><code>&lt;script&gt;Example only&lt;/script&gt;</code></pre>\n`;
    writeFileSync(join(htmlDirectory, "lamp.html"), source);
    writeFileSync(join(jsonDirectory, "lamp.report.json"), JSON.stringify({ records, body }));
    const route = "/reports/desk-light/1";
    const openHtml = await withBoard(htmlDirectory, (base) => html(base, route));
    expect(withoutDiagramFileNames(openHtml)).toBe(withoutDiagramFileNames(await withBoard(jsonDirectory, (base) => html(base, route))));
    expect(openHtml).toContain("Keep the lamp.");
    expect(openHtml).toContain("Order one spare bulb.");
    expect(openHtml).toContain("Room owner");
    expect(openHtml).toContain("&lt;script&gt;Example only&lt;/script&gt;");
    expect(openHtml).not.toContain("<script");
    const decisionSource = JSON.stringify({ ...decision, report: { reportId: "desk-light", version: 1 } });
    writeFileSync(join(htmlDirectory, "decision.json"), decisionSource);
    writeFileSync(join(jsonDirectory, "decision.json"), decisionSource);
    const [fromHtml, index] = await withBoard(htmlDirectory, async (base) => [await html(base, route), await html(base, "/")]);
    expect(withoutDiagramFileNames(fromHtml)).toBe(withoutDiagramFileNames(await withBoard(jsonDirectory, (base) => html(base, route))));
    expect(fromHtml).toContain('id="decisions"');
    expect(fromHtml).toContain(">Complete</span>");
    expect(fromHtml).not.toContain("Room owner");
    expect(boardList(index, "active")).not.toContain(`href="${route}"`);
    expect(boardList(index, "inactive")).toContain(`href="${route}"`);
  } finally {
    rmSync(htmlDirectory, { recursive: true, force: true });
    rmSync(jsonDirectory, { recursive: true, force: true });
  }
}, 60000);

function boardList(page: string, id: string): string {
  const section = page.match(new RegExp(`<section aria-labelledby="${id}"[^>]*>([\\s\\S]*?)</section>`))?.[1];
  if (!section) throw new Error(`Missing board list: ${id}`);
  return section;
}

function claimCard(page: string, id: string): string {
  const claims = boardList(page, "claims");
  const start = claims.indexOf(`id="claim-${id}"`);
  if (start < 0) throw new Error(`Missing claim: ${id}`);
  const next = claims.indexOf('id="claim-', start + 1);
  return claims.slice(start, next < 0 ? undefined : next);
}

const reportSections = [
  ["/reports/csv-export/1", "Question", "Method", "Findings", "Negative result", "Assumptions",
    "Not tested", "Source of expectation", "18 строк данных без заголовка", 'href="#evidence-export-run"',
    'id="evidence-export-run"'],
  ["/reports/csv-retry/1", "Compare options", "Оставить повтор вручную", "Добавить кнопку повтора",
    "Reversibility", "Выбранный фильтр", "Изменение интерфейса", "Recommended", 'id="decisions"',
    "Decided by", 'href="#option-retry"', "Кнопку легко убрать в следующем выпуске"],
  ["/reports/empty-list-review/1", "0123456789abcdef0123456789abcdef01234567", "Change details",
    "Checks", "Passed", "Not run", "перед запросом согласования", "Risk", "Rollback"],
  ["/reports/invoice-fixture/1", "Change · Observation", 'id="claim-empty-data"', "Steps", "Check",
    "Unknowns", "First check"],
  ["/reports/invoice-card/1", "Test setup", "Firefox 140", "320 × 700 CSS px", ">Before</h3>",
    ">After</h3>", 'href="#evidence-card-before"', 'href="#evidence-card-after"', "Location", "Text alternative",
    "Changes needed"],
] as const;

test("lists active and complete reports separately instead of treating every example as active", async () => {
  await withBoard(examples, async (base) => {
    const page = await html(base, "/");
    const active = boardList(page, "active");
    const inactive = boardList(page, "inactive");
    expect(page).toContain('<html lang="en">');
    expect(page).not.toContain("Version 1");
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

test("shows each report's date and time in the board lists instead of leaving the revision timestamp in the file", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    const morning = { ...research, reportId: "morning-export", reportedAt: "2026-01-01T09:00:00Z" };
    const evening = {
      ...research, reportId: "evening-export", reportedAt: "2026-06-01T18:30:00Z", nextStepOwner: null,
    };
    writeFileSync(join(directory, "morning.json"), JSON.stringify(morning));
    writeFileSync(join(directory, "evening.json"), JSON.stringify(evening));
    await withBoard(directory, async (base) => {
      const page = await html(base, "/");
      const active = boardList(page, "active");
      const inactive = boardList(page, "inactive");
      expect(active).toContain('href="/reports/morning-export/1"');
      expect(active).toContain('<time dateTime="2026-01-01T09:00:00Z">1 Jan 2026, 09:00 UTC</time>');
      expect(inactive).toContain('href="/reports/evening-export/1"');
      expect(inactive).toContain('<time dateTime="2026-06-01T18:30:00Z">1 Jun 2026, 18:30 UTC</time>');
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("opens the board for an older report without reportedAt and shows no date on its row instead of refusing the directory", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    const { reportedAt: _reportedAt, ...older } = { ...research, reportId: "older-export" };
    writeFileSync(join(directory, "older.json"), JSON.stringify(older));
    await withBoard(directory, async (base) => {
      const active = boardList(await html(base, "/"), "active");
      expect(active).toContain('href="/reports/older-export/1"');
      expect(active).not.toContain("<time");
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("renders each report's required parts instead of showing only a generic summary", async () => {
  await withBoard(examples, async (base) => {
    for (const [path, ...expected] of reportSections) {
      const page = await html(base, path);
      expect(page).not.toContain("Version 1");
      for (const text of ["Conclusion", "Report details", ...expected]) {
        expect(page).toContain(text);
      }
      expect(page).toContain('id="notes"');
      expect(page).toContain("<form");
    }
  });
});

const reportFixtures = [research, choice, review, status, visualReview];

test.each(reportFixtures)("keeps $type approval on its old URL instead of approving a new revision", async (report) => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    writeFileSync(join(directory, "first.json"), JSON.stringify(report));
    writeFileSync(join(directory, "second.json"), JSON.stringify({
      ...report, version: 2, nextStepOwner: { kind: "person", name: "Release owner" },
    }));
    writeFileSync(join(directory, "decision.json"), JSON.stringify({
      ...decision, report: { reportId: report.reportId, version: 1 },
    }));
    await withBoard(directory, async (base) => {
      const index = await html(base, "/");
      const older = `/reports/${report.reportId}/1`;
      const newer = `/reports/${report.reportId}/2`;
      expect(boardList(index, "active")).toContain(`href="${newer}"`);
      expect(boardList(index, "active")).toContain("Version 2");
      expect(boardList(index, "inactive")).toContain(`href="${older}"`);
      expect(boardList(index, "inactive")).toContain("Version 1");
      const first = await html(base, older);
      expect(first).toContain("Superseded");
      expect(first).toContain("Version 1");
      expect(first).toContain(`href="${newer}"`);
      expect(first).toContain('id="decisions"');
      const second = await html(base, newer);
      expect(second).toContain("Version 2");
      expect(second).not.toContain('id="decisions"');
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

async function withDecidedReport(
  report: typeof review | typeof status,
  check: (base: URL, reportPath: string) => Promise<void>,
): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify(report));
    writeFileSync(join(directory, "decision.json"), JSON.stringify({
      ...decision, report: { reportId: report.reportId, version: report.version },
    }));
    await withBoard(directory, (base) => check(base, `/reports/${report.reportId}/${report.version}`));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("moves a decided review with a person owner out of Active instead of still asking for action", async () => {
  await withDecidedReport({ ...review, nextStepOwner: { kind: "person", name: "Release owner" } }, async (base, path) => {
    const index = await html(base, "/");
    expect(boardList(index, "active")).not.toContain(`href="${path}"`);
    expect(boardList(index, "inactive")).toContain(`href="${path}"`);
    const report = await html(base, path);
    expect(report).toContain(">Complete</span>");
    expect(report).toContain('id="decision-csv-retry-choice"');
    expect(report).not.toContain("Release owner");
  });
});

test("keeps agent-owned status work active instead of hiding the next step after a decision", async () => {
  await withDecidedReport(status, async (base, path) => {
    const index = await html(base, "/");
    const active = boardList(index, "active");
    expect(active).toContain(`href="${path}"`);
    expect(active).toContain("Открыть пустой список при ширине 320 пикселей CSS.");
    expect(boardList(index, "inactive")).not.toContain(`href="${path}"`);
    const report = await html(base, path);
    expect(report).toContain("Открыть пустой список при ширине 320 пикселей CSS.");
    expect(report).toContain('id="decision-csv-retry-choice"');
  });
});

test("shows each evidence source once on the page instead of copying it into links", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    for (const report of reportFixtures) {
      writeFileSync(join(directory, `${report.type}.json`), JSON.stringify({
        ...report,
        evidence: report.evidence.map((record) => ({
          ...record, source: `Evidence source ${record.evidenceId}`,
        })),
      }));
    }
    await withBoard(directory, async (base) => {
      for (const report of reportFixtures) {
        const page = await html(base, `/reports/${report.reportId}/1`);
        for (const record of report.evidence) {
          expect(page).toContain(`id="evidence-${record.evidenceId}"`);
          expect(page.split(`Evidence source ${record.evidenceId}`)).toHaveLength(2);
        }
      }
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("shows matching evidence results once without opening the technical details", async () => {
  await withBoard(examples, async (base) => {
    const page = await html(base, "/reports/empty-list-review/1");
    const evidence = page.slice(page.indexOf('id="evidence"'));
    expect(evidence.split("Счетов пока нет.")).toHaveLength(2);
    expect(evidence).toContain(">Expected and observed</dt>");
    const details = evidence.match(/<details([^>]*)>([\s\S]*?)<\/details>/);
    expect(details?.[1]).not.toMatch(/\bopen\b/u);
    expect(details?.[2]).toContain(">Command</dt>");
    expect(details?.[2]).toContain("scripts/capture-empty-list.ts");
    expect(evidence.slice(0, details?.index)).not.toContain(">Command</dt>");
  });
});

test("shows the option comparison and recommendation before the evidence instead of burying the choice", async () => {
  await withBoard(examples, async (base) => {
    const page = await html(base, "/reports/retry-release/1");
    expect(boardList(page, "details")).toContain("Why this option");
    expect(page).toMatch(/<summary[^>]*><h2[^>]*>Evidence and checks<\/h2><\/summary>/u);
    expect(page.indexOf('aria-labelledby="details"')).toBeLessThan(page.indexOf('id="evidence"'));
  });
});

test("shows one shared reversibility result instead of repeating it under both options", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  const reversibility = "Both choices can be undone before the release.";
  try {
    writeFileSync(join(directory, "choice.json"), JSON.stringify({
      ...choice,
      options: choice.options.map((option) => ({ ...option, reversibility })),
    }));
    await withBoard(directory, async (base) => {
      const page = await html(base, "/reports/csv-retry/1");
      const comparison = boardList(page, "details");
      expect(comparison.split(reversibility)).toHaveLength(2);
      expect(comparison).toMatch(new RegExp(`<td [^>]*colSpan="2"[^>]*><div[^>]*><p>${reversibility}`));
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("does not repeat report options or their question when a decision records the same choice", async () => {
  await withBoard(examples, async (base) => {
    const page = await html(base, "/reports/csv-retry/1");
    expect(page.split("Как повторять скачивание CSV после обрыва сети?")).toHaveLength(2);
    expect(page.split("Добавить кнопку повтора")).toHaveLength(2);
    expect(boardList(page, "decisions")).toContain('href="#option-retry"');
    expect(boardList(page, "claims")).toContain("Inference · Unchecked");
  });
});

test("does not repeat a research conclusion in the main text or hide an observed finding in the proof", async () => {
  await withBoard(examples, async (base) => {
    const page = await html(base, "/reports/csv-export/1");
    const boundary = page.indexOf('id="evidence"');
    expect(boundary).toBeGreaterThan(0);
    const main = page.slice(0, boundary);
    const proof = page.slice(boundary);
    expect(main.split("18 строк данных без заголовка.")).toHaveLength(2);
    expect(proof.split("18 строк данных без заголовка.")).toHaveLength(2);
    expect(main.split("Число строк совпало с числом выбранных заказов.")).toHaveLength(2);
    expect(page.split("Повторное скачивание после обрыва сети.")).toHaveLength(2);
    expect(page).not.toContain("Сбой сети не проверяли");
    expect(page).not.toContain('id="claim-network-retry"');
    expect(boardList(page, "claims")).toContain('href="#conclusion"');
    expect(page.split("Число строк не подтверждает, что каждый заказ представлен ровно один раз.")).toHaveLength(2);
    expect(boardList(page, "claims")).toContain('id="claim-row-count"');
    expect(boardList(page, "claims")).toContain('href="#evidence-export-run"');
  });
});

test("links a claim to the evidence that states it instead of leaving only a generic evidence link", async () => {
  await withBoard(examples, async (base) => {
    const rowCount = claimCard(await html(base, "/reports/csv-export/1"), "row-count");
    expect(rowCount).toContain('<a class="text-link" href="#evidence-export-run">See Evidence 1</a>');
    expect(rowCount).not.toContain(">Evidence 1</a>");
    const visual = await html(base, "/reports/invoice-card/1");
    const button = claimCard(visual, "button");
    expect(button).toContain('<a class="text-link" href="#evidence-card-after">See After</a>');
    expect(button).not.toContain(">After</a>");
    const wrap = claimCard(visual, "wrap");
    expect(wrap).toContain("После переноса название читается целиком.");
    expect(wrap).toContain('href="#evidence-card-before">Before</a>');
    expect(wrap).toContain('href="#evidence-card-after">After</a>');
  });
});

test("links the option basis to the evidence that states it instead of to a claim that hides the text", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify({
      ...choice,
      claims: choice.claims.map((claim) => ({ ...claim, kind: "observation", checkStatus: "checked", evidenceIds: ["filter-run"] })),
      evidence: [{
        evidenceId: "filter-run",
        kind: "artifact",
        source: "Снимок окна экспорта после повтора.",
        excerpt: choice.recommendation.basis,
        artifactVersion: "2.4.2",
        environment: "Демо-установка с контрольным набором.",
        observedAt: "2026-01-01T09:00:00Z",
      }],
    }));
    await withBoard(directory, async (base) => {
      const page = await html(base, "/reports/csv-retry/1");
      const basis = page.match(/>Why this option<\/dt><dd>([\s\S]*?)<\/dd>/)?.[1];
      expect(basis).toContain(choice.recommendation.basis);
      expect(basis).toContain('href="#evidence-filter-run" aria-label="Evidence 1"');
      expect(basis).toContain(">[1]</a>");
      expect(page).not.toContain("See supporting claim");
      expect(claimCard(page, "retry-preserves-filter")).toContain('href="#evidence-filter-run">See Evidence 1</a>');
      const boundary = page.indexOf('id="evidence"');
      expect(page.slice(0, boundary).split(choice.recommendation.basis)).toHaveLength(2);
      expect(page.slice(boundary).split(choice.recommendation.basis)).toHaveLength(2);
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("keeps a partial check visible instead of treating every evidence-backed finding as fully checked", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    writeFileSync(join(directory, "report.json"), JSON.stringify({
      ...research,
      claims: research.claims.map((claim) => claim.claimId === "no-missing-rows" ? {
        ...claim, checkStatus: "partially-checked",
      } : claim),
    }));
    await withBoard(directory, async (base) => {
      const findings = boardList(await html(base, "/reports/csv-export/1"), "claims");
      expect(findings).toContain("Negative result · Inference · Partially checked");
      expect(findings).not.toContain("Observation · Checked");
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

test("shows diagram evidence links beside its title, description, and source instead of hiding the references", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    const diagram = {
      diagramId: "timer-flow",
      notation: "mermaid",
      source: "flowchart LR; Timer -->|turns off| Lamp",
      title: "Timer flow",
      description: "The timer turns off the lamp.",
      evidenceIds: ["export-run"],
    };
    writeFileSync(join(directory, "research.json"), JSON.stringify({ ...research, diagrams: [diagram] }));
    const briefRecords = {
      schemaVersion: 1,
      type: "brief",
      reportId: "desk-light",
      version: 1,
      subject: "Desk light",
      ...lampOutline,
      scope: "Window desk",
      conclusion: "Keep the new lamp.",
      author: { kind: "agent", name: "Desk agent" },
      nextStep: null,
      limits: [],
      claims: [],
      evidence: [],
      questions: [],
    };
    const briefBody = lampContextHtml + "<section><h2>Timer</h2><diagram " +
      'notation="mermaid" title="Timer flow" description="The timer turns off the lamp.">' +
      "flowchart LR; Timer -->|turns off| Lamp</diagram></section>";
    writeFileSync(join(directory, "lamp.html"), `---\n${JSON.stringify(briefRecords)}\n---\n${briefBody}\n`);
    await withBoard(directory, async (base) => {
      for (const path of ["/reports/csv-export/1", "/reports/desk-light/1"]) {
        const page = await html(base, path);
        expect(page).toContain("<figure");
        expect(page).toContain("Timer flow");
        expect(page).toContain("The timer turns off the lamp.");
        expect(page).toContain("flowchart LR; Timer --&gt;|turns off| Lamp");
      }
      const reportPage = await html(base, "/reports/csv-export/1");
      expect(reportPage).toContain('id="diagram-timer-flow"');
      const diagrams = reportPage.match(/<section[^>]*aria-labelledby="diagrams"[\s\S]*?<\/section>/)?.[0];
      expect(diagrams).toContain('href="#evidence-export-run"');
      expect(diagrams).toContain("Evidence 1");
      expect(reportPage).toContain('id="evidence-export-run"');
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("uses the assigned owner instead of presenting a research exclusion as the next step", async () => {
  await withBoard(examples, async (base) => {
    const page = await html(base, "/reports/csv-export/1");
    const nextStep = page.match(/<aside\b[^>]*>[\s\S]*?<\/aside>/)?.[0];
    expect(nextStep).toContain("Агент проверки");
    expect(page).not.toContain("Next with agent");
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

test("hides the next-step sidebar on superseded briefs instead of presenting an old revision as actionable", async () => {
  const directory = mkdtempSync(join(tmpdir(), "manus-board-"));
  try {
    const records = (version: number, nextStep: unknown) => ({
      schemaVersion: 1,
      type: "brief",
      reportId: "desk-light",
      version,
      reportedAt: "2026-01-01T09:00:00Z",
      subject: "Desk light",
      ...lampOutline,
      scope: "Window desk",
      conclusion: "Keep the lamp.",
      author: { kind: "agent", name: "Desk agent" },
      nextStep,
      limits: [],
      claims: [],
      evidence: [],
      questions: [],
    });
    const body = [lampContext, lampDiagramPart];
    const retired = { action: "Order one spare bulb.", owner: { kind: "person", name: "Room owner" } };
    const current = { action: "Order two spare bulbs.", owner: { kind: "person", name: "Room owner" } };
    writeFileSync(join(directory, "v1.report.json"), JSON.stringify({ records: records(1, null), body }));
    writeFileSync(join(directory, "v2.report.json"), JSON.stringify({ records: records(2, retired), body }));
    writeFileSync(join(directory, "v3.report.json"), JSON.stringify({ records: records(3, current), body }));
    await withBoard(directory, async (base) => {
      for (const route of ["/reports/desk-light/1", "/reports/desk-light/2"]) {
        const page = await html(base, route);
        expect(page).toContain(">Superseded</span>");
        expect(page).not.toContain("<aside");
      }
      const live = await html(base, "/reports/desk-light/3");
      const sidebar = live.match(/<aside\b[^>]*>[\s\S]*?<\/aside>/)?.[0];
      expect(sidebar).toContain("Next step");
      expect(sidebar).toContain("Order two spare bulbs.");
      expect(sidebar).toContain("Room owner");
    });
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

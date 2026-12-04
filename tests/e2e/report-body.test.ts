import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lampOutline, lampContext, lampContextHtml, lampDiagramPart, lampDiagramHtml } from "../fixtures/lamp-brief.ts";

const cli = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
const records = {
  schemaVersion: 1,
  type: "brief",
  reportId: "reading-room",
  version: 1,
  subject: "Reading room lights",
  author: { kind: "agent", name: "Desk agent" },
  ...lampOutline,
  scope: "The desk beside the window",
  conclusion: "Keep the new lamp.",
  claims: [],
  evidence: [],
  limits: [],
  nextStep: null,
  questions: [],
};

function runBrief(extension: "html" | "report.json", source: string, command: "validate" | "serve" = "validate") {
  const dir = mkdtempSync(join(tmpdir(), "manus-body-"));
  try {
    const file = join(dir, `report.${extension}`);
    writeFileSync(file, source);
    const args = command === "validate" ? [file] : [dir, "--port", "0"];
    const proc = Bun.spawnSync([process.execPath, cli, command, ...args], { timeout: 5000 });
    return { code: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString().replaceAll(file, `report.${extension}`) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function validate(extension: "html" | "report.json", source: string) {
  return runBrief(extension, source);
}

function html(body: string, manifest: unknown = records) {
  return `---\n${JSON.stringify(manifest)}\n---\n${body}\n`;
}

test("refuses a script instead of passing it through as a report part", () => {
  expect(validate("html", html("<p>Keep the lamp.</p>\n<script></script>"))).toEqual({
    code: 1,
    stdout: "",
    stderr: "Line 5: Remove <script>; it is not a report part.\nFile: report.html\n",
  });
});

test("refuses an event handler instead of passing it through on an allowed part", () => {
  expect(validate("html", html('<p onclick="">Keep the lamp.</p>'))).toEqual({
    code: 1,
    stdout: "",
    stderr: "Line 4: Remove onclick from <p>; that attribute is not allowed.\nFile: report.html\n",
  });
});

test("refuses an authored style instead of letting it hide report content", () => {
  expect(validate("html", html('<p\n style="display:none">Keep the lamp.</p>')).stderr).toStartWith("Line 5: Remove style");
});

test("refuses automatic paragraph repair instead of moving a list outside a paragraph", () => {
  expect(validate("html", html("<p>Keep the lamp.\n<ul><li>One switch.</li></ul></p>")).stderr)
    .toStartWith("Line 5: Move <ul> out of <p>");
});

test("refuses a short row instead of printing a table with missing cells", () => {
  const table = "<table><caption>Desk</caption><thead><tr><th>Light</th><th>Result</th></tr></thead>" +
    "<tbody><tr><td>510</td></tr></tbody></table>";
  expect(validate("html", html(table)).stderr).toBe("Line 4: Use <td> cells and give each body row as many cells as the header row.\nFile: report.html\n");
});

test("refuses a broken evidence link instead of rendering a link to an absent record", () => {
  expect(validate("html", html('<p><a href="#evidence-missing">Lamp receipt</a></p>')).stderr)
    .toBe("Line 4: Add the evidence record for #evidence-missing or fix the link.\nFile: report.html\n");
});

test("refuses a recommendation that names an option the question did not offer", () => {
  const options = [
    { optionId: "keep", label: "Keep", result: "Use the lamp." },
    { optionId: "replace", label: "Replace", result: "Try a new lamp." },
  ];
  const questions = [{
    questionId: "light", question: "Which lamp should we keep?", options,
    recommendation: { optionId: "other", basis: "No wiring changes." },
  }];
  expect(validate("html", html("<p>The lamp is ready.</p>", { ...records, questions })).stderr)
    .toBe("Line 2: Fix $.questions[0].recommendation.optionId: No option with ID: other\nFile: report.html\n");
});

test("reports each forbidden attribute instead of stopping at the first one", () => {
  expect(validate("html", html('<p onclick="" style="">Keep the lamp.</p>')).stderr).toBe(
    "Line 4: Remove onclick from <p>; that attribute is not allowed.\n" +
    "Line 4: Remove style from <p>; that attribute is not allowed.\nFile: report.html\n",
  );
});

test("reports a records problem beside a body problem instead of hiding it until the body passes", () => {
  expect(validate("html", html("<script></script>", { ...records, nextStep: "soon" })).stderr).toBe(
    "Line 2: Fix $.nextStep: Expected object | null\n" +
    "Line 4: Remove <script>; it is not a report part.\nFile: report.html\n",
  );
});

test("refuses an unsupported entity instead of showing its source text on the page", () => {
  expect(validate("html", html("<p>Light &mdash; 510&#160;lux</p>")).stderr).toBe(
    "Line 4: Write the character for &mdash; itself, or write &amp; for a literal &.\n" +
    "Line 4: Write the character for &#160; itself, or write &amp; for a literal &.\nFile: report.html\n",
  );
});

test("keeps a bare ampersand as text instead of refusing it as an entity", () => {
  expect(validate("html", html(lampContextHtml + lampDiagramHtml + "<p>Lamp &amp; desk & chair</p>")).code)
    .toBe(0);
});

test("refuses an upper-case record link instead of accepting a fragment the page never matches", () => {
  const evidence = [{
    evidenceId: "lamp", kind: "artifact", source: "Lamp receipt", excerpt: "One lamp",
    artifactVersion: "1", environment: "Desk", observedAt: "2026-01-01T09:00:00Z",
  }];
  expect(validate("html", html('<p><a href="#EVIDENCE-lamp">Receipt</a></p>', { ...records, evidence })).stderr)
    .toBe("Line 4: Use #evidence-ID or #question-ID for record links. Move source links to Evidence and checks.\nFile: report.html\n");
});

test("names the slash in a self-closing break instead of reporting a malformed attribute", () => {
  expect(validate("html", html("<p>One<br/>Two<br />Three</p>")).stderr).toBe(
    "Line 4: Write <br> without a slash.\n" +
    "Line 4: Write <br> without a slash.\nFile: report.html\n",
  );
});

test("refuses an invalid JSON body link at its line instead of accepting an untyped target", () => {
  const source = JSON.stringify({ records, body: [{
    tag: "p",
    children: [{ tag: "a", href: "#question-missing", children: [{ text: "Review the choice" }] }],
  }] }, null, 2);
  const line = source.split("\n").findIndex((text) => text.includes('"tag": "a"'));
  expect(validate("report.json", source).stderr)
    .toBe(`Line ${line}: Add the question record for #question-missing or fix the link.\nFile: report.report.json\n`);
});

test("refuses JSON body styles with one fix each instead of advice for every other part shape", () => {
  const source = JSON.stringify({ records, body: [
    { tag: "p", style: "display:none", children: [{ text: "Read me" }] },
    { tag: "p", onclick: "run()", children: [{ text: "Read me" }] },
  ] }, null, 2);
  const lines = source.split("\n");
  const style = lines.findIndex((text) => text.includes('"style":')) + 1;
  const onclick = lines.findIndex((text) => text.includes('"onclick":')) + 1;
  expect(validate("report.json", source).stderr).toBe(
    `Line ${style}: Fix $.body[0].style: Expected no excess property\n` +
    `Line ${onclick}: Fix $.body[1].onclick: Expected no excess property\nFile: report.report.json\n`,
  );
});

test.each(["html", "report.json"] as const)(
  "quotes missing outline keys in %s instead of printing ambiguous dotted paths",
  (extension) => {
    for (const key of Object.keys(lampOutline)) {
      const incomplete = { ...records, [key]: undefined };
      const source = extension === "html" ? html(lampContextHtml + lampDiagramHtml, incomplete)
        : JSON.stringify({ records: incomplete, body: [lampContext, lampDiagramPart] });
      const field = extension === "html" ? "$" : "$.records";
      expect(validate(extension, source)).toEqual({
        code: 1,
        stdout: "",
        stderr: `Line ${extension === "html" ? 2 : 1}: Fix ${field}[${JSON.stringify(key)}]: Missing key\nFile: report.${extension}\n`,
      });
    }
  },
);

const diagramAttrs = 'notation="mermaid" title="Timer flow" description="The timer turns off the lamp."';
const diagramSource = "flowchart LR; Timer -->|turns off| Lamp";

test("accepts a diagram in a section instead of refusing a titled figure", () => {
  const body = `<section><h2>Timer</h2><diagram ${diagramAttrs}>${diagramSource}</diagram></section>`;
  expect(validate("html", html(lampContextHtml + body)).code).toBe(0);
});

test("accepts a JSON diagram part instead of refusing a titled figure", () => {
  const source = JSON.stringify({ records, body: [lampContext, {
    tag: "section",
    children: [
      { tag: "h2", children: [{ text: "Timer" }] },
      {
        tag: "diagram",
        notation: "mermaid",
        source: diagramSource,
        title: "Timer flow",
        description: "The timer turns off the lamp.",
      },
    ],
  }] }, null, 2);
  expect(validate("report.json", source).code).toBe(0);
});

test.each([
  ["title", "# Timer flow"],
  ["title", "![Timer](https://example.test/timer.png)"],
  ["description", "# The timer turns off the lamp."],
  ["description", "![Timer](https://example.test/timer.png)"],
] as const)("refuses diagram %s with unsupported Markdown %s instead of rendering empty text", (field, value) => {
  const attrs = {
    notation: "mermaid",
    title: "Timer flow",
    description: "The timer turns off the lamp.",
    [field]: value,
  };
  const attributes = Object.entries(attrs).map(([name, text]) => `${name}="${text}"`).join(" ");
  const result = validate("html", html(`<diagram ${attributes}>${diagramSource}</diagram>`));
  expect(result.code).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain(`Line 4: Use supported Markdown for the diagram ${field}.`);
});

test.each(["html", "report.json"] as const)(
  "refuses diagram source at 4000 characters in %s instead of treating the limit as inclusive",
  (extension) => {
    function document(length: number) {
      const source = "A".repeat(length);
      return extension === "html" ? html(`${lampContextHtml}<diagram ${diagramAttrs}>${source}</diagram>`)
        : JSON.stringify({ records, body: [lampContext, {
          tag: "diagram", notation: "mermaid", title: "Timer flow",
          description: "The timer turns off the lamp.", source,
        }] });
    }
    expect(validate(extension, document(3999)).code).toBe(0);
    const result = validate(extension, document(4000));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Keep diagram source under 4000 characters.");
  },
);

test.each(["<<interface>> A", "<widget>", "</widget>", "<p>", "</p>", "<diagram>"])(
  "refuses diagram literal markup %s with escape advice instead of telling the author to delete it",
  (source) => {
    const result = validate("html", html(`<diagram ${diagramAttrs}>classDiagram\n${source}</diagram>`));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("write &lt; for a literal <.");
    expect(result.stderr).not.toContain("Remove <");
    expect(result.stderr).not.toContain("Add a quoted");
    expect(result.stderr).not.toContain("no matching tag");
    const escaped = source.replaceAll("<", "&lt;");
    expect(validate("html", html(`${lampContextHtml}<diagram ${diagramAttrs}>classDiagram\n${escaped}</diagram>`)).code).toBe(0);
  },
);

test("refuses a diagram without a text description instead of showing a figure no one can check", () => {
  const body = `<section><h2>Timer</h2><diagram notation="mermaid" title="Timer flow">${diagramSource}</diagram></section>`;
  expect(validate("html", html(body)).stderr).toBe("Line 4: Add a quoted description to <diagram>.\nFile: report.html\n");
});

test("refuses an unknown diagram notation instead of saving source the board cannot draw", () => {
  const body = `<section><h2>Timer</h2><diagram notation="plantuml" title="Timer flow" ` +
    `description="The timer turns off the lamp.">${diagramSource}</diagram></section>`;
  expect(validate("html", html(body)).stderr).toBe("Line 4: Use mermaid or excalidraw as the diagram notation.\nFile: report.html\n");
});

test("refuses an oversized diagram source instead of saving text the page cannot show", () => {
  const body = `<section><h2>Timer</h2><diagram ${diagramAttrs}>${"A-->B\n".repeat(700)}</diagram></section>`;
  expect(validate("html", html(body)).stderr).toBe("Line 4: Keep diagram source under 4000 characters.\nFile: report.html\n");
});

test("refuses a diagram inside a paragraph instead of drawing a figure where only text belongs", () => {
  const body = `<p><diagram ${diagramAttrs}>${diagramSource}</diagram></p>`;
  expect(validate("html", html(body)).stderr)
    .toBe("Line 4: Move <diagram> out of <p> or use an allowed part there.\nFile: report.html\n");
});

test("refuses a JSON diagram inside a paragraph instead of drawing a figure where only text belongs", () => {
  const source = JSON.stringify({ records, body: [{
    tag: "p",
    children: [{
      tag: "diagram",
      notation: "mermaid",
      source: diagramSource,
      title: "Timer flow",
      description: "The timer turns off the lamp.",
    }],
  }] }, null, 2);
  const line = source.split("\n").findIndex((text) => text.includes('"tag": "diagram"'));
  expect(validate("report.json", source).stderr)
    .toBe(`Line ${line}: Move <diagram> out of <p> or use an allowed part there.\nFile: report.report.json\n`);
});

test("refuses a diagram that links to missing evidence instead of keeping a dangling evidence link", () => {
  const body = `<section><h2>Timer</h2><diagram ${diagramAttrs} evidence="missing-run">${diagramSource}</diagram></section>`;
  expect(validate("html", html(body)).stderr)
    .toBe("Line 4: Add the evidence record for missing-run or fix the diagram evidence.\nFile: report.html\n");
});

test("names the report diagrams field and the brief diagram part instead of sending brief writers to a field briefs refuse", () => {
  const proc = Bun.spawnSync([process.execPath, cli, "guide", "diagram"]);
  const output = proc.stdout.toString();
  expect(proc.exitCode).toBe(0);
  expect(output).toContain("a report's diagrams field");
  expect(output).toContain("<diagram> part in a brief body");
});

const placementCases = [
  {
    title: "refuses a text-only brief instead of accepting theses as its visualization",
    htmlBody: lampContextHtml,
    jsonBody: [lampContext],
    hasDiagram: false,
    rule: "Visualization over text",
  },
  {
    title: "refuses a late thesis list instead of letting detail open the brief",
    htmlBody: "<p>The switch worked after restart.</p>" + lampContextHtml,
    jsonBody: [{ tag: "p", children: [{ text: "The switch worked after restart." }] }, lampContext],
    hasDiagram: true,
    rule: "Context first",
  },
  {
    title: "refuses two sentences in one thesis instead of counting the whole list item as one",
    htmlBody: "<ol><li><strong>Keep the lamp.</strong> The timer works.</li></ol>",
    jsonBody: [{ tag: "ol", children: [{ tag: "li", children: [
      { tag: "strong", children: [{ text: "Keep the lamp." }] }, { text: " The timer works." },
    ] }] }],
    hasDiagram: true,
    rule: "Context first",
  },
  {
    title: "refuses an empty thesis instead of treating a blank list item as decision context",
    htmlBody: "<ul><li> </li></ul>",
    jsonBody: [{ tag: "ul", children: [{ tag: "li", children: [{ text: " " }] }] }],
    hasDiagram: true,
    rule: "Context first",
  },
  {
    title: "refuses an unaccented thesis instead of accepting a plain text opening",
    htmlBody: "<ul><li>The timer turns off the lamp.</li></ul>",
    jsonBody: [{ tag: "ul", children: [{ tag: "li", children: [{ text: "The timer turns off the lamp." }] }] }],
    hasDiagram: true,
    rule: "Context first",
  },
];

for (const { title, htmlBody, jsonBody, hasDiagram, rule } of placementCases) {
  test.each(["html", "report.json"] as const)(`%s ${title} in validate and serve`, (extension) => {
    const source = extension === "html" ? html(htmlBody + (hasDiagram ? lampDiagramHtml : ""))
      : JSON.stringify({ records, body: [...jsonBody, ...(hasDiagram ? [lampDiagramPart] : [])] });
    for (const command of ["validate", "serve"] as const) {
      const result = runBrief(extension, source, command);
      expect(result.code).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain(rule + ":");
    }
  });
}

test.each(["html", "report.json"] as const)("accepts a wrapped %s thesis instead of counting source newlines as sentences", (extension) => {
  const source = extension === "html"
    ? html("<ul>\n<li>Provider readers disagree on whether to keep\n<strong>quota headroom</strong> when a reset is malformed.</li>\n</ul>" + lampDiagramHtml)
    : JSON.stringify({ records, body: [{ tag: "ul", children: [{ tag: "li", children: [
      { text: "Provider readers disagree on whether to keep\n" },
      { tag: "strong", children: [{ text: "quota headroom" }] },
      { text: " when a reset is malformed." },
    ] }] }, lampDiagramPart] });
  expect(validate(extension, source)).toEqual({ code: 0, stdout: "Valid\n", stderr: "" });
});

test("prints the requested playbook instead of the full guide", () => {
  const proc = Bun.spawnSync([process.execPath, cli, "guide", "comparison"]);
  const output = proc.stdout.toString();
  expect(proc.exitCode).toBe(0);
  expect(output).toStartWith("Every report needs five text fields");
  expect(output).toContain("\nComparison\n");
  expect(output).toContain("\nGood:");
  expect(output).toContain("\nBad:");
  expect(output).not.toContain("\nTable\n");
});

const boundaryParagraph = "The review board keeps the selected option and the report revision together. " +
  "The reader can open the receipt later to check who sent the choice and which revision the board showed on the last screen.";
const sourceUrl = "https://example.org/observations/lamp";

function briefWithParagraph(extension: "html" | "report.json", text: string) {
  return extension === "html"
    ? html(lampContextHtml + lampDiagramHtml + `<p>${text}</p>`)
    : JSON.stringify({ records, body: [lampContext, lampDiagramPart, { tag: "p", children: [{ text }] }] });
}

test.each(["html", "report.json"] as const)(
  "accepts a 35-word %s paragraph but refuses a 36th word",
  (extension) => {
    expect(validate(extension, briefWithParagraph(extension, boundaryParagraph)).code).toBe(0);
    const result = validate(extension, briefWithParagraph(extension, boundaryParagraph + " Today."));
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/Line \d+: Keep each paragraph or bullet to 35 words.+Evidence and checks/u);
  },
);

test.each(["html", "report.json"] as const)(
  "refuses %s body source links instead of letting them bypass Evidence and checks",
  (extension) => {
    const source = extension === "html"
      ? html(lampContextHtml + lampDiagramHtml + `<p><a href="${sourceUrl}">Lamp record</a></p>`)
      : JSON.stringify({ records, body: [lampContext, lampDiagramPart, {
        tag: "p", children: [{ tag: "a", href: sourceUrl, children: [{ text: "Lamp record" }] }],
      }] });
    const result = validate(extension, source);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Move source links to an evidence record or a check in Evidence and checks.");
  },
);

test("refuses a Markdown source link in an outline field but accepts it in verification steps", () => {
  const body = lampContextHtml + lampDiagramHtml;
  const sourceLink = `Read the [lamp record](${sourceUrl}).`;
  const result = validate("html", html(body, { ...records, "Already done": sourceLink }));
  expect(result.stderr).toContain('Line 2: Fix $["Already done"]: Move source links');
  expect(result.code).toBe(1);
  const proof = validate("html", html(body, { ...records, checks: [sourceLink] }));
  expect(proof.code).toBe(0);
});

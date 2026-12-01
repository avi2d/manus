import { escapeHtml, markdown, markdownLabel } from "./markdown-html.ts";
import type { Report } from "./board.ts";

export function page(title: string, content: string, board = false): string {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)} | manus</title>
<link rel="stylesheet" href="/board.css">
</head>
<body>
<a class="skip" href="#main">К содержанию</a>
<header class="masthead"><div class="frame masthead-inner">
  <span class="wordmark">manus</span>
  ${board ? "" : '<nav aria-label="Навигация"><a href="/">Все отчёты</a></nav>'}
</div></header>
<main id="main" class="frame" tabindex="-1">${content}</main>
</body>
</html>`;
}

export function link(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}">${label}</a>`;
}

export function list(items: readonly string[], className = ""): string {
  return `<ul${className ? ` class="${className}" role="list"` : ""}>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`;
}

export function field(label: string, html: string): string {
  return `<div><dt>${label}</dt><dd>${html}</dd></div>`;
}

export function textField(label: string, text: string): string {
  return field(label, markdown(text));
}

export function actor(value: Report["author"]): string {
  return `${markdownLabel(value.name)} <span class="muted">(${value.kind === "person" ? "человек" : "агент"})</span>`;
}

export function subsection(title: string, content: string): string {
  return `<div class="subsection"><h3>${title}</h3>${content}</div>`;
}

export function empty(text: string): string {
  return `<p class="muted">${text}</p>`;
}

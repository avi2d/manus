import { reportType, reportUrl, type BoardEntry, type Decision, type Report } from "./board.ts";
import { escapeHtml, markdown, markdownLabel } from "./markdown-html.ts";
import { actor, empty, field, link, list, page, textField } from "./page-html.ts";
import { reportDetails } from "./report-details.ts";
import { claimId, evidenceId, evidenceLink } from "./report-links.ts";

function stepOwner({ report }: BoardEntry): Report["nextStepOwner"] {
  return report.type === "status" ? report.waitingOn[0]?.owner ?? report.nextStepOwner : report.nextStepOwner;
}

function waitsForPerson(entry: BoardEntry): boolean {
  return entry.state.kind === "active" && stepOwner(entry)?.kind === "person";
}

function stateLabel(entry: BoardEntry): string {
  switch (entry.state.kind) {
    case "superseded": return "Заменён новой версией";
    case "complete": return "Завершён";
    case "active": {
      const owner = stepOwner(entry);
      if (owner?.kind === "person") {
        return entry.report.type === "option-choice" && entry.decisions.length === 0 ? "Ждёт вашего решения" : "Ждёт человека";
      }
      if (owner?.kind === "agent") return "Следующий шаг у агента";
      return "Остались шаги";
    }
  }
}

function activeStep({ report, decisions }: BoardEntry): string | undefined {
  switch (report.type) {
    case "status": return report.waitingOn[0]?.response ?? report.remainingSteps[0]?.step;
    case "option-choice": return decisions.length === 0 ? report.question : undefined;
    case "research": return report.notChecked[0];
    case "review": return report.requiredChecks.find((check) => check.status === "not-run")?.reason;
    case "visual-review": return undefined;
  }
}

function nextStep(entry: BoardEntry): string {
  const { report, state } = entry;
  if (state.kind === "superseded") {
    return link(reportUrl({ reportId: report.reportId, version: state.version }), `Открыть версию ${state.version}`);
  }
  if (state.kind === "active") return markdownLabel(activeStep(entry) ?? report.conclusion);
  if (entry.decisions.length) {
    return entry.decisions.map((decision) => `Выбрано: ${optionLabel(decision, decision.selectedOptionId)}`).join(" · ");
  }
  return markdownLabel(report.conclusion);
}

export function boardPage(entries: Iterable<BoardEntry>): string {
  const waiting: string[] = [];
  const otherActive: string[] = [];
  const inactive: string[] = [];
  for (const entry of entries) {
    const { report, state } = entry;
    const waitingOnPerson = waitsForPerson(entry);
    const rows = waitingOnPerson ? waiting : state.kind === "active" ? otherActive : inactive;
    rows.push(`<div class="row-type">${reportType(report)} · Версия ${report.version}</div>
      <div class="row-title">${link(reportUrl(report), markdownLabel(report.subject))}</div>
      <p><span class="tag${waitingOnPerson ? " waiting" : ""}">${stateLabel(entry)}</span> ${nextStep(entry)}</p>`);
  }
  const active = [...waiting, ...otherActive];
  return page("Отчёты", `<h1>Отчёты</h1>
<section aria-labelledby="active"><h2 id="active">Активные <span class="count">${active.length}</span></h2>
${active.length ? list(active, "rows") : empty("Нет отчётов с незавершёнными шагами.")}</section>
<section aria-labelledby="inactive"><h2 id="inactive">Неактивные <span class="count">${inactive.length}</span></h2>
${inactive.length ? list(inactive, "rows") : empty("Нет завершённых или заменённых отчётов.")}</section>`, true);
}

const claimKinds = { observation: "Наблюдение", inference: "Вывод", unknown: "Неизвестно" } as const;
const checkStatuses = { checked: "Проверено", "partially-checked": "Частично проверено", "not-checked": "Не проверено" } as const;

function claimsSection(report: Report): string {
  if (!report.claims.length) return empty("Утверждений нет.");
  return list(report.claims.map((claim) => `<article class="record" id="${escapeHtml(claimId(claim.claimId))}" tabindex="-1">
    <p class="eyebrow">${claimKinds[claim.kind]} · ${checkStatuses[claim.checkStatus]}</p>
    ${markdown(claim.text)}
    ${claim.evidenceIds.length ? list(claim.evidenceIds.map((id) => evidenceLink(report, id))) : empty("Нет ссылки на доказательство.")}
  </article>`), "cards");
}

function utcTime(value: string): string {
  return `<time datetime="${escapeHtml(value)}">${escapeHtml(value)}</time>`;
}

function evidenceRecord(record: Report["evidence"][number]): string {
  const run = record.kind === "run" ? [
    textField("Входные данные", record.input),
    textField("Команда", record.command),
    textField("Источник ожидания", record.expectation.source),
    textField("Ожидание", record.expectation.result),
    textField("Результат", record.observedResult),
    textField("Где найти результат", record.output),
  ].join("") : "";
  return `<article class="record" id="${escapeHtml(evidenceId(record.evidenceId))}" tabindex="-1">
    <h3>${markdownLabel(record.source)}</h3>
    <dl>${textField("Источник", record.source)}
    ${textField("Фрагмент", record.excerpt)}
    ${textField("Версия или SHA", record.artifactVersion)}
    ${textField("Среда", record.environment)}
    ${field("Время наблюдения", utcTime(record.observedAt))}
    ${run}</dl>
  </article>`;
}

function optionLabel(decision: Decision, id: string): string {
  const option = decision.options.find((item) => item.optionId === id);
  return option ? markdownLabel(option.label) : escapeHtml(id);
}

function renderDecision(decision: Decision): string {
  return `<article class="record" id="decision-${escapeHtml(decision.decisionId)}" tabindex="-1">
    <h3>${markdownLabel(decision.question)}</h3>
    ${list(decision.options.map((option) => `<strong>${markdownLabel(option.label)}</strong>${markdown(option.result)}`))}
    <dl>
    ${field("Рекомендация", `<strong>${optionLabel(decision, decision.recommendation.optionId)}</strong>${markdown(decision.recommendation.basis)}`)}
    ${field("Выбранный вариант", optionLabel(decision, decision.selectedOptionId))}
    ${field("Кто решил", actor(decision.decidedBy))}
    ${field("Время решения", utcTime(decision.decidedAt))}
    ${decision.reason ? textField("Причина выбора", decision.reason) : ""}
    </dl>
  </article>`;
}

function summary(entry: BoardEntry): string {
  const { report } = entry;
  const evidenceIds = [...new Set(report.claims.flatMap((claim) => claim.evidenceIds))];
  const keyIds = evidenceIds.length ? evidenceIds : report.evidence.map((record) => record.evidenceId);
  const keyEvidence = keyIds.slice(0, 3).map((id) => {
    const record = report.evidence.find((item) => item.evidenceId === id);
    return record ? `${evidenceLink(report, id)}<div class="muted">${markdownLabel(record.excerpt)}</div>` : "";
  });
  const firstLimit = report.limits[0];
  const step = activeStep(entry) ?? stepOwner(entry)?.name;
  return `<section class="summary" aria-labelledby="conclusion">
    <h2 id="conclusion">Вывод</h2>${markdown(report.conclusion)}
    <div class="key"><p class="key-label">Ключевые доказательства</p>
    ${keyEvidence.length ? list(keyEvidence) : empty("Нет приложенных доказательств.")}
    ${keyIds.length > 3 ? `<p>${link("#evidence", "Все доказательства")}</p>` : ""}
    ${firstLimit ? `<div><span class="key-label">Ограничение</span>${markdown(firstLimit)}</div>` : ""}
    ${entry.state.kind === "active" ? `<p>${link("#next-step", "Следующий шаг")}${step ? `: ${markdownLabel(step)}` : ""}</p>` : ""}
    ${entry.decisions.length ? `<p>${link("#decisions", "Записанные решения")}</p>` : ""}</div>
  </section>`;
}

function renderNextStepOwner(entry: BoardEntry): string {
  if (entry.state.kind === "superseded") return `<p>${nextStep(entry)}.</p>`;
  const owner = stepOwner(entry);
  if (owner) return `<p>${actor(owner)}</p>`;
  return entry.state.kind === "active" ? empty("Ответственный за следующий шаг не указан.") : empty("Следующего шага нет.");
}

export function reportPage(entry: BoardEntry): string {
  const { report } = entry;
  const decisions = entry.decisions;
  return page(report.subject, `<header>
    <p class="eyebrow">${reportType(report)} · Версия ${report.version} · ${stateLabel(entry)}</p>
    <h1>${markdownLabel(report.subject)}</h1>
  </header>
  ${summary(entry)}
  ${decisions.length ? `<section aria-labelledby="decisions"><h2 id="decisions">Записанные решения</h2>
    ${decisions.map(renderDecision).join("")}</section>` : ""}
  ${reportDetails(report)}
  <section aria-labelledby="claims"><h2 id="claims">Утверждения</h2>${claimsSection(report)}</section>
  <section aria-labelledby="evidence"><h2 id="evidence">Доказательства</h2>
    ${report.evidence.length ? report.evidence.map(evidenceRecord).join("") : empty("Нет приложенных доказательств.")}</section>
  <section aria-labelledby="limits"><h2 id="limits">Ограничения</h2>
    ${report.limits.length ? list(report.limits.map(markdown)) : empty("Ограничения не указаны.")}</section>
  <section aria-labelledby="next-step"><h2 id="next-step">Ответственный за следующий шаг</h2>${renderNextStepOwner(entry)}</section>
  <section aria-labelledby="context"><h2 id="context">Об отчёте</h2><dl>
    ${field("Автор", actor(report.author))}${textField("Область проверки", report.scope)}
  </dl></section>`);
}

export function missingPage(): string {
  return page("Отчёт не найден", "<h1>Отчёт не найден</h1><p>Проверьте ссылку или откройте отчёт на доске.</p>");
}

import type { Report } from "./board.ts";
import { escapeHtml, markdown, markdownLabel } from "./markdown-html.ts";
import { actor, empty, field, list, subsection, textField } from "./page-html.ts";
import { claimLink, evidenceLink } from "./report-links.ts";

type OfType<T extends Report["type"]> = Extract<Report, { type: T }>;

function listOrEmpty(items: readonly string[], message: string): string {
  return items.length ? list(items) : empty(message);
}

function research(report: OfType<"research">): string {
  return `<dl>${textField("Вопрос", report.question)}${textField("Метод", report.method)}</dl>
  ${subsection("Находки", list(report.findingClaimIds.map((id) => claimLink(report, id))))}
  ${subsection("Отрицательные результаты", listOrEmpty(report.negativeResultClaimIds.map((id) => claimLink(report, id)), "Отрицательных результатов нет."))}
  ${subsection("Допущения", listOrEmpty(report.assumptions.map(markdown), "Допущения не указаны."))}
  ${subsection("Что не проверили", listOrEmpty(report.notChecked.map(markdown), "Другие непроверенные случаи не указаны."))}`;
}

function choice(report: OfType<"option-choice">): string {
  const recommended = report.options.find((option) => option.optionId === report.recommendation.optionId);
  return `${subsection("Вопрос", markdown(report.question))}
  ${subsection("Рекомендация", `<p><strong>${recommended ? markdownLabel(recommended.label) : escapeHtml(report.recommendation.optionId)}</strong></p>${markdown(report.recommendation.basis)}`)}
  <div class="split subsection">${report.options.map((option) => `<article class="record">
    <h3>${markdownLabel(option.label)}</h3>
    <dl>${textField("Результат", option.result)}${textField("Обратимость", option.reversibility)}
    ${report.criteria.map((criterion) => {
      const assessment = option.assessments.find((item) => item.criterionId === criterion.criterionId);
      return assessment ? textField(markdownLabel(criterion.label), assessment.result) : "";
    }).join("")}</dl></article>`).join("")}</div>`;
}

const checkLabel = { passed: "Пройдена", failed: "Не пройдена", "not-run": "Не запускали" } as const;

function review(report: OfType<"review">): string {
  return `<dl>${field("Точный SHA", `<code>${escapeHtml(report.sha)}</code>`)}
  ${textField("Изменение", report.change)}${textField("Риск", report.risk)}${textField("Откат", report.rollback)}</dl>
  ${subsection("Обязательные проверки", listOrEmpty(report.requiredChecks.map((check) =>
    `<p><strong>${markdownLabel(check.name)}</strong> · ${checkLabel[check.status]}</p>
    ${check.status === "not-run" ? markdown(check.reason) : `<p>${evidenceLink(report, check.evidenceId)}</p>`}`),
    "Обязательные проверки не указаны."))}`;
}

function status(report: OfType<"status">): string {
  return `${subsection("Что изменилось", listOrEmpty(report.changeClaimIds.map((id) => claimLink(report, id)), "Изменения не указаны."))}
  ${subsection("Оставшиеся шаги", listOrEmpty(report.remainingSteps.map(({ step, check }) =>
    `<dl>${textField("Шаг", step)}${textField("Проверка", check)}</dl>`), "Шагов не осталось."))}
  ${subsection("От кого ждём ответа", listOrEmpty(report.waitingOn.map(({ owner, response }) =>
    `<p>${actor(owner)}</p>${markdown(response)}`), "Ничей ответ не нужен."))}
  ${subsection("Что ещё неизвестно", listOrEmpty(report.uncertainties.map(({ unknown, firstCheck }) =>
    `${markdown(unknown)}<dl>${textField("Первая проверка", firstCheck)}</dl>`), "Неизвестное не указано."))}`;
}

function visualState(report: OfType<"visual-review">, title: string, id: string): string {
  const evidence = report.evidence.find((record) => record.evidenceId === id);
  return `<article class="record"><h3>${title}</h3><p>${evidenceLink(report, id)}</p>
    ${evidence ? `<dl>${textField("Версия", evidence.artifactVersion)}${textField("Что видно", evidence.excerpt)}</dl>` : ""}</article>`;
}

function visualReview(report: OfType<"visual-review">): string {
  return `<dl>${textField("Общие входные данные", report.input)}${textField("Браузер", report.browser)}
  ${field("Размер окна", `${report.viewport.width} × ${report.viewport.height} пикселей CSS`)}
  ${field("Вердикт", `<strong>${report.verdict === "accept" ? "Принять" : "Нужны изменения"}</strong>`)}</dl>
  <div class="split subsection">${visualState(report, "До", report.beforeEvidenceId)}
  ${visualState(report, "После", report.afterEvidenceId)}</div>
  ${subsection("Находки", listOrEmpty(report.findings.map((finding) =>
    `<p>${claimLink(report, finding.claimId)}</p><dl>${textField("Где", finding.location)}
    ${textField("Текстовое описание", finding.textAlternative)}</dl>`), "Находок нет."))}`;
}

const section = (title: string, details: string) =>
  `<section aria-labelledby="details"><h2 id="details">${title}</h2>${details}</section>`;

export function reportDetails(report: Report): string {
  switch (report.type) {
    case "research": return section("Ход исследования", research(report));
    case "option-choice": return section("Сравнение вариантов", choice(report));
    case "review": return section("Проверка изменения", review(report));
    case "status": return section("Ход работы", status(report));
    case "visual-review": return section("Сравнение версий", visualReview(report));
  }
}

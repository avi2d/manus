import { createElement, type ReactElement, type ReactNode } from "react";
import { bodyDiagramKey, type BodyNode } from "./body-parts.ts";
import type { Brief } from "./brief.ts";
import { DiagramFigure, type DiagramAssets } from "./diagram-view.tsx";
import { Markdown } from "./markdown-view.tsx";
import { RecordCard, Section } from "./page-ui.tsx";
import { Badge } from "./ui.tsx";

function textOf(node: BodyNode): string {
  if ("text" in node) return node.text;
  if (node.tag === "diagram") return node.title;
  return node.children.map(textOf).join("");
}

function part(node: BodyNode, path: readonly number[], assets: DiagramAssets | undefined): ReactNode {
  const key = path.at(-1);
  if ("text" in node) return node.text;
  if (node.tag === "br") return <br key={key} />;
  if (node.tag === "diagram") {
    const name = bodyDiagramKey(path);
    return <DiagramFigure key={key} name={name} title={node.title} source={node.source} description={node.description}
      image={assets?.images.get(name)} error={assets?.errors.get(name)} />;
  }
  const children = node.children.map((child, index) => part(child, [...path, index], assets));
  if (node.tag === "a") return <a key={key} href={node.href} className="text-link">{children}</a>;
  if (node.tag === "table") {
    const [caption] = node.children;
    const label = caption ? textOf(caption).trim() || "Report table" : "Report table";
    return <div key={key} role="region" aria-label={label} tabIndex={0} className="report-table">
      <table>{children}</table>
    </div>;
  }
  return createElement(node.tag, { key }, children);
}

export function BriefBody({ body, assets }: {
  readonly body: Brief["body"]; readonly assets?: DiagramAssets | undefined;
}): ReactElement {
  return <div className="report-body markdown">{body.map((node, index) => part(node, [index], assets))}</div>;
}

type Question = Brief["questions"][number];

function BriefQuestion({ question }: { readonly question: Question }) {
  return <RecordCard id={`question-${question.questionId}`}>
    <h3 className="font-semibold"><Markdown text={question.question} inline /></h3>
    <ul role="list" className="divide-y">
      {question.options.map(({ optionId, label, result }) => <li key={optionId} className="space-y-1 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <strong><Markdown text={label} inline /></strong>
          {optionId === question.recommendation.optionId ? <Badge variant="outline">Recommended</Badge> : null}
        </div>
        <Markdown text={result} />
        {optionId === question.recommendation.optionId && result !== question.recommendation.basis
          ? <div className="text-sm text-muted-foreground"><Markdown text={question.recommendation.basis} /></div> : null}
      </li>)}
    </ul>
  </RecordCard>;
}

export function BriefQuestions({ questions }: { readonly questions: Brief["questions"] }): ReactElement | null {
  if (!questions.length) return null;
  return <Section id="questions" title={questions.length === 1 ? "Question" : "Questions"}>
    {questions.map((question) => <BriefQuestion key={question.questionId} question={question} />)}
  </Section>;
}

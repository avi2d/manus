import { createElement, type ReactElement, type ReactNode } from "react";
import { bodyDiagramKey, bodyDiagrams, bodyText, type BodyNode } from "./body-parts.ts";
import type { Brief } from "./brief.ts";
import { DiagramFigure, type DiagramAssets } from "./diagram-view.tsx";

type BodyDiagram = ReturnType<typeof bodyDiagrams>[number];

export function openingBodyDiagram(report: Brief): BodyDiagram | undefined {
  return bodyDiagrams(report.body)[0];
}

function BodyDiagramFigure({ diagram, assets }: {
  readonly diagram: BodyDiagram; readonly assets: DiagramAssets | undefined;
}): ReactElement {
  const { key, node } = diagram;
  return <DiagramFigure name={key} title={node.title} source={node.source} description={node.description}
    image={assets?.images.get(key)} error={assets?.errors.get(key)} />;
}

function shiftedHeading(tag: string): string {
  return tag === "h2" ? "h3" : tag === "h3" ? "h4" : tag;
}

function part(
  node: BodyNode, path: readonly number[], assets: DiagramAssets | undefined, openingDiagram?: BodyDiagram,
): ReactNode {
  const key = path.at(-1);
  if ("text" in node) return node.text;
  if (node.tag === "br") return <br key={key} />;
  if (node.tag === "diagram") {
    const name = bodyDiagramKey(path);
    return name === openingDiagram?.key ? null : <BodyDiagramFigure key={key} diagram={{ key: name, node }} assets={assets} />;
  }
  const children = node.children.map((child, index) => part(child, [...path, index], assets, openingDiagram));
  if ((node.tag === "section" || node.tag === "figure") && node.children.every((child, index) =>
    children[index] === null || ("text" in child ? !child.text.trim()
      : node.tag === "section" ? child.tag === "h2" || child.tag === "h3" : child.tag === "figcaption"))) return null;
  if (node.tag === "a") return <a key={key} href={node.href} className="text-link">{children}</a>;
  if (node.tag === "table") {
    const [caption] = node.children;
    const label = caption ? bodyText(caption).trim() || "Report table" : "Report table";
    return <div key={key} role="region" aria-label={label} tabIndex={0} className="report-table">
      <table>{children}</table>
    </div>;
  }
  return createElement(shiftedHeading(node.tag), { key }, children);
}

type BriefParts = {
  readonly report: Brief;
  readonly assets: DiagramAssets | undefined;
  readonly openingDiagram: BodyDiagram | undefined;
};

export function BriefOpening({ report, assets, openingDiagram }: BriefParts): ReactElement {
  const [context] = report.body;
  return <div className="space-y-4">
    <section aria-labelledby="decision-context" className="min-w-0">
      <h3 id="decision-context" className="sr-only">Decision context</h3>
      <div className="brief-theses markdown">{context ? part(context, [0], assets) : null}</div>
    </section>
    {openingDiagram ? <BodyDiagramFigure diagram={openingDiagram} assets={assets} /> : null}
  </div>;
}

export function BriefBody({ report, assets, openingDiagram }: BriefParts): ReactElement | null {
  const details = report.body.slice(1).map((node, index) => part(node, [index + 1], assets, openingDiagram));
  return details.some((detail) => detail !== null) ? <div className="report-body markdown">{details}</div> : null;
}

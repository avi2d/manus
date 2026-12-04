import { createElement, type ReactElement, type ReactNode } from "react";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table.tsx";
import { bodyDiagramKey, bodyDiagrams, bodyText, type BodyNode, type BodyTag } from "./body-parts.ts";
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
    return <Table key={key} className="caption-top" containerProps={{
      role: "region", "aria-label": label, tabIndex: 0, className: "report-table",
    }}>{children}</Table>;
  }
  return bodyElement(node.tag, key, children);
}

function bodyElement(tag: Exclude<BodyTag, "a" | "br" | "diagram" | "table">, key: number | undefined, children: ReactNode): ReactElement {
  if (tag === "caption") return <TableCaption key={key} className="mt-0 px-3 py-2 text-left font-semibold text-foreground">{children}</TableCaption>;
  if (tag === "thead") return <TableHeader key={key}>{children}</TableHeader>;
  if (tag === "tbody") return <TableBody key={key}>{children}</TableBody>;
  if (tag === "tr") return <TableRow key={key} className="hover:bg-transparent">{children}</TableRow>;
  if (tag === "th") return <TableHead key={key} scope="col" className="h-auto min-w-24 max-w-72 px-3 py-2 align-top whitespace-normal">{children}</TableHead>;
  if (tag === "td") return <TableCell key={key} className="h-auto min-w-24 max-w-72 px-3 py-2 align-top whitespace-normal">{children}</TableCell>;
  return createElement(shiftedHeading(tag), { key }, children);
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
      <h2 id="decision-context" className="sr-only">Decision context</h2>
      <div className="brief-theses markdown">{context ? part(context, [0], assets) : null}</div>
    </section>
    {openingDiagram ? <BodyDiagramFigure diagram={openingDiagram} assets={assets} /> : null}
  </div>;
}

export function BriefBody({ report, assets, openingDiagram }: BriefParts): ReactElement | null {
  const details = report.body.slice(1).map((node, index) => part(node, [index + 1], assets, openingDiagram));
  return details.some((detail) => detail !== null) ? <div className="report-body markdown">{details}</div> : null;
}

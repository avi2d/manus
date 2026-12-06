import { createElement, Fragment, type ReactElement, type ReactNode } from "react";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table.tsx";
import { bodyDiagramKey, bodyDiagrams, bodyText, linkedEvidenceId, type BodyNode, type BodyTag } from "./body-parts.ts";
import { reportUrl } from "./board.ts";
import type { Brief } from "./brief.ts";
import { DiagramFigure, type DiagramAssets } from "./diagram-view.tsx";
import { EvidenceMarker } from "./report-links.tsx";

type BodyDiagram = ReturnType<typeof bodyDiagrams>[number];

export function openingBodyDiagram(report: Brief): BodyDiagram | undefined {
  return bodyDiagrams(report.body)[0];
}

function BodyDiagramFigure({ diagram, report, assets, canReview }: {
  readonly diagram: BodyDiagram;
} & Pick<BriefParts, "report" | "assets" | "canReview">): ReactElement {
  const { key, node } = diagram;
  const reviewNoteHref = canReview ? `${reportUrl(report)}?noteDiagram=${key}#new-note` : undefined;
  return <DiagramFigure name={key} diagram={node} assets={assets} reviewNoteHref={reviewNoteHref}
    markers={node.evidenceIds?.map((id) => <EvidenceMarker key={id} report={report} id={id} />)} />;
}

function shiftedHeading(tag: string): string {
  return tag === "h2" ? "h3" : tag === "h3" ? "h4" : tag;
}

function part(
  node: BodyNode, path: readonly number[], props: BriefParts,
): ReactNode {
  const { report, assets, openingDiagram, canReview } = props;
  const key = path.at(-1);
  if ("text" in node) return node.text;
  if (node.tag === "br") return <br key={key} />;
  if (node.tag === "diagram") {
    const name = bodyDiagramKey(path);
    return name === openingDiagram?.key ? null
      : <BodyDiagramFigure key={key} diagram={{ key: name, node }} report={report} assets={assets} canReview={canReview} />;
  }
  const children = node.children.map((child, index) => part(child, [...path, index], props));
  if ((node.tag === "section" || node.tag === "figure") && node.children.every((child, index) =>
    children[index] === null || ("text" in child ? !child.text.trim()
      : node.tag === "section" ? child.tag === "h2" || child.tag === "h3" : child.tag === "figcaption"))) return null;
  if (node.tag === "a") {
    const id = linkedEvidenceId(node.href);
    return id === undefined ? <a key={key} href={node.href} className="text-link">{children}</a>
      : <Fragment key={key}>{children}<EvidenceMarker report={report} id={id} /></Fragment>;
  }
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
  readonly canReview: boolean;
};

function openingTable(report: Brief): BodyNode | undefined {
  const [, diagram, table] = report.body;
  if (diagram && "tag" in diagram && diagram.tag === "diagram" && table && "tag" in table && table.tag === "table") return table;
}

export function BriefOpening(props: BriefParts): ReactElement {
  const { report, assets, openingDiagram, canReview } = props;
  const [context] = report.body;
  const table = openingTable(report);
  return <div className="space-y-4">
    <section aria-labelledby="decision-context" className="min-w-0">
      <h2 id="decision-context" className="sr-only">Decision context</h2>
      <div className="brief-theses markdown">{context ? part(context, [0], props) : null}</div>
    </section>
    {openingDiagram ? <BodyDiagramFigure diagram={openingDiagram} report={report} assets={assets} canReview={canReview} /> : null}
    {table ? part(table, [2], props) : null}
  </div>;
}

export function BriefBody(props: BriefParts): ReactElement | null {
  const { report } = props;
  const table = openingTable(report);
  const details = report.body.slice(1).map((node, index) => node === table ? null : part(node, [index + 1], props));
  return details.some((detail) => detail !== null) ? <div className="report-body markdown">{details}</div> : null;
}

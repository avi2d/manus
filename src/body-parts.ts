import { Predicate, Schema, SchemaParser } from "effect";
import { isWebLink, MainText, Markdown } from "./markdown.ts";
import { paragraphIssue, sourceLinkFix } from "./report-prose.ts";
import { DiagramNotation, diagramNotationFix, diagramSourceIssue, isAuthoringDiagramNotation } from "./diagram-notation.ts";
import { recordIdPattern } from "./schema.ts";

const prose = ["p", "ul", "ol", "pre", "figure", "table", "blockquote"] as const;
const inline = ["strong", "em", "code", "br"] as const;
const elementTags = [
  ...prose, ...inline, "section", "h2", "h3", "li", "figcaption",
  "caption", "thead", "tbody", "tr", "th", "td",
] as const;
const tags = [...elementTags, "diagram"] as const;
const ElementTag = Schema.Literals(tags);
const ElementName = Schema.Literals(elementTags);
export const elementTag = Schema.is(ElementTag);
export function linkedEvidenceId(href: string): string | undefined {
  return /^#evidence-([A-Za-z0-9][A-Za-z0-9._-]*)$/u.exec(href)?.[1];
}
const isQuestionLink = (href: string) => /^#question-[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(href);
export const isBodyLink = (href: string): boolean =>
  linkedEvidenceId(href) !== undefined || isQuestionLink(href) ||
  (isWebLink(href) && new URL(href).username === "" && new URL(href).password === "");

export const bodyLinkFix = "Use #evidence-ID or #question-ID for record links. Move source links to Evidence and checks.";

const Text = Schema.Struct({ text: Schema.String });
const Link = Schema.Struct({
  tag: Schema.Literal("a"),
  href: Schema.String.check(Schema.makeFilter((href) =>
    isBodyLink(href) ? undefined : bodyLinkFix)),
});
const Element = Schema.Struct({ tag: ElementName });
type Tag = (typeof Element.Type | typeof Link.Type)["tag"] | "diagram";
type DiagramShape = typeof DiagramNode.Type;
type NodeShape = typeof Text.Type | DiagramShape | (
  (typeof Element.Type | typeof Link.Type) & { readonly children: readonly NodeShape[] }
);

const childrenSchema = Schema.Array(Schema.suspend((): Schema.Codec<NodeShape> => Node));
const LinkNode = Schema.Struct({ ...Link.fields, children: childrenSchema });
const ElementNode = Schema.Struct({ ...Element.fields, children: childrenSchema });
const DiagramNode = Schema.Struct({
  tag: Schema.Literal("diagram"),
  notation: DiagramNotation,
  source: Schema.String,
  title: Markdown,
  description: Markdown,
  evidenceIds: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isPattern(recordIdPattern, {
    message: "Expected an ID made of letters, digits, dots, underscores, or hyphens",
  })))),
});
// Schema.Union reports every member's issues, so one wrong field would also ask for the fields of other part shapes.
const Node: Schema.Codec<NodeShape> = Schema.declareConstructor<NodeShape>()(
  [Text, LinkNode, DiagramNode, ElementNode],
  ([text, link, diagram, element]) => (input, _ast, options) => {
    if (Predicate.isObject(input) && Object.hasOwn(input, "text")) return SchemaParser.decodeUnknownEffect(text)(input, options);
    if (Predicate.isObject(input) && input.tag === "a") return SchemaParser.decodeUnknownEffect(link)(input, options);
    if (Predicate.isObject(input) && input.tag === "diagram") return SchemaParser.decodeUnknownEffect(diagram)(input, options);
    return SchemaParser.decodeUnknownEffect(element)(input, options);
  },
);

export const Body = Schema.Array(Node);
export type BodyNode = typeof Body.Type[number];
export type BodyTag = Tag;

export function bodyText(node: BodyNode): string {
  if ("text" in node) return node.text;
  if (node.tag === "diagram") return node.title;
  if (node.tag === "br") return " ";
  return node.children.map(bodyText).join("");
}

export function bodyDiagramKey(path: readonly number[]): string {
  return "body-" + path.join(".");
}

export function bodyDiagrams(
  body: readonly BodyNode[],
  path: readonly number[] = [],
): ReadonlyArray<{ readonly key: string; readonly node: DiagramShape }> {
  return body.flatMap((node, index) => {
    const at = [...path, index];
    if (!("tag" in node)) return [];
    if (node.tag === "diagram") return [{ key: bodyDiagramKey(at), node }];
    return bodyDiagrams(node.children, at);
  });
}

const phrasing = [...inline, "a", "text"] as const;
const noLink = [...inline, "text"] as const;
const flow = [...prose, "h2", "section"] as const;
const allowedChildren: Readonly<Record<Tag | "body", readonly (Tag | "text")[]>> = {
  body: [...flow, "diagram"],
  section: [...prose, "h2", "h3", "diagram"],
  blockquote: ["p"],
  h2: phrasing,
  h3: phrasing,
  p: phrasing,
  strong: phrasing,
  em: phrasing,
  a: noLink,
  code: ["text"],
  br: [],
  ul: ["li"],
  ol: ["li"],
  li: [...phrasing, "p", "ul", "ol"],
  pre: ["code"],
  figure: ["p", "pre", "table", "figcaption", "diagram"],
  diagram: [],
  figcaption: phrasing,
  table: ["caption", "thead", "tbody"],
  caption: phrasing,
  thead: ["tr"],
  tbody: ["tr"],
  tr: ["th", "td"],
  th: phrasing,
  td: phrasing,
};

export const maxBodyDepth = 32;
export function acceptsText(parent: Tag | "body"): boolean {
  return allowedChildren[parent].includes("text");
}

type RecordLinks = { readonly evidence: ReadonlySet<string>; readonly questions: ReadonlySet<string> };
type BodyIssue = { readonly path: readonly number[]; readonly fix: string };

function tableIssue(children: readonly BodyNode[]): string | undefined {
  const [caption, head, rows, ...extra] = children;
  if (!caption || !head || !rows || extra.length ||
    !("tag" in caption) || caption.tag !== "caption" ||
    !("tag" in head) || head.tag !== "thead" ||
    !("tag" in rows) || rows.tag !== "tbody") {
    return "Use one <caption>, one <thead>, then one <tbody> in <table>.";
  }
  const [header] = head.children;
  if (head.children.length !== 1 || !header || !("tag" in header) || header.tag !== "tr" ||
    !header.children.length || header.children.some((cell) => !("tag" in cell) || cell.tag !== "th")) {
    return "Use one header row with <th> cells in <thead>.";
  }
  if (!rows.children.length || rows.children.some((row) => !("tag" in row) || row.tag !== "tr" ||
    row.children.length !== header.children.length || row.children.some((cell) => !("tag" in cell) || cell.tag !== "td"))) {
    return "Use <td> cells and give each body row as many cells as the header row.";
  }
}

function linkIssue(href: string, records: RecordLinks, insideLink: boolean, authoring: boolean): string | undefined {
  if (insideLink) return "Move the inner link outside the outer link.";
  if (authoring && isWebLink(href)) return sourceLinkFix;
  const evidence = linkedEvidenceId(href);
  if (evidence !== undefined && !records.evidence.has(evidence)) {
    return `Add the evidence record for ${href} or fix the link.`;
  }
  if (isQuestionLink(href) && !records.questions.has(href.slice("#question-".length))) {
    return `Add the question record for ${href} or fix the link.`;
  }
}

type Location = { readonly parent: Tag | "body"; readonly path: readonly number[]; readonly insideLink: boolean };

function diagramIssue(node: DiagramShape, records: RecordLinks, authoring: boolean): string | undefined {
  if (authoring && !isAuthoringDiagramNotation(node.notation)) return diagramNotationFix;
  if (!/\S/u.test(node.title)) return "Add a title to the diagram.";
  if (!/\S/u.test(node.description)) return "Add a text description to the diagram.";
  if (!Schema.is(Markdown)(node.title)) return "Use supported Markdown for the diagram title.";
  if (!Schema.is(Markdown)(node.description)) return "Use supported Markdown for the diagram description.";
  if (authoring && (!Schema.is(MainText)(node.title) || !Schema.is(MainText)(node.description))) {
    return "Keep the diagram title and description short. " + sourceLinkFix;
  }
  const sourceIssue = diagramSourceIssue(node.notation, node.source);
  if (sourceIssue) return sourceIssue;
  for (const id of node.evidenceIds ?? []) {
    if (!recordIdPattern.test(id)) return `Fix the diagram evidence ID: ${id}.`;
    if (!records.evidence.has(id)) return `Add the evidence record for ${id} or fix the diagram evidence.`;
  }
}

function partIssue(node: BodyNode, location: Location, records: RecordLinks, authoring: boolean): string | undefined {
  if (location.path.length > maxBodyDepth) return `Limit nesting to ${maxBodyDepth} levels.`;
  const tag = "tag" in node ? node.tag : "text";
  if (!allowedChildren[location.parent].includes(tag)) {
    const part = tag === "text" ? "text" : `<${tag}>`;
    return `Move ${part} out of <${location.parent}> or use an allowed part there.`;
  }
  if ("text" in node) return;
  if (node.tag === "a") return linkIssue(node.href, records, location.insideLink, authoring);
  if (authoring && node.tag === "p") return paragraphIssue(bodyText(node));
  if (authoring && node.tag === "li") {
    return paragraphIssue(node.children.filter((child) => "text" in child ||
      (child.tag !== "p" && child.tag !== "ul" && child.tag !== "ol")).map(bodyText).join(""));
  }
}

export function checkBody(body: readonly BodyNode[], records: RecordLinks, authoring = true): readonly BodyIssue[] {
  const issues: BodyIssue[] = [];
  function checkPart(node: BodyNode, path: readonly number[], location: Location): void {
    const fix = partIssue(node, { ...location, path }, records, authoring);
    if (fix) issues.push({ path, fix });
    if (!("tag" in node) || path.length > maxBodyDepth) return;
    if (node.tag === "diagram") {
      const diagramFix = diagramIssue(node, records, authoring);
      if (diagramFix) issues.push({ path, fix: diagramFix });
      return;
    }
    visit(node.children, { parent: node.tag, path, insideLink: location.insideLink || node.tag === "a" });
    if (node.tag === "table") {
      const tableFix = tableIssue(node.children);
      if (tableFix) issues.push({ path, fix: tableFix });
    }
  }
  function visit(nodes: readonly BodyNode[], location: Location): void {
    for (const [index, node] of nodes.entries()) checkPart(node, [...location.path, index], location);
  }
  visit(body, { parent: "body", path: [], insideLink: false });
  return issues;
}

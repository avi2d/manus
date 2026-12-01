import { Predicate, Schema, SchemaParser } from "effect";
import { isWebLink } from "./markdown.ts";

const prose = ["p", "ul", "ol", "pre", "figure", "table", "blockquote"] as const;
const inline = ["strong", "em", "code", "br"] as const;
const tags = [
  ...prose, ...inline, "section", "h2", "h3", "li", "figcaption",
  "caption", "thead", "tbody", "tr", "th", "td",
] as const;
const ElementTag = Schema.Literals(tags);
export const elementTag = Schema.is(ElementTag);
const isEvidenceLink = (href: string) => /^#evidence-[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(href);
const isQuestionLink = (href: string) => /^#question-[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(href);
export const isBodyLink = (href: string): boolean =>
  isEvidenceLink(href) || isQuestionLink(href) ||
  (isWebLink(href) && new URL(href).username === "" && new URL(href).password === "");

const Text = Schema.Struct({ text: Schema.String });
const Link = Schema.Struct({
  tag: Schema.Literal("a"),
  href: Schema.String.check(Schema.makeFilter((href) =>
    isBodyLink(href) ? undefined : "Use an absolute HTTP or HTTPS URL without credentials, or link to a record")),
});
const Element = Schema.Struct({ tag: ElementTag });
type Tag = (typeof Element.Type | typeof Link.Type)["tag"];
type NodeShape = typeof Text.Type | (
  (typeof Element.Type | typeof Link.Type) & { readonly children: readonly NodeShape[] }
);

const childrenSchema = Schema.Array(Schema.suspend((): Schema.Codec<NodeShape> => Node));
const LinkNode = Schema.Struct({ ...Link.fields, children: childrenSchema });
const ElementNode = Schema.Struct({ ...Element.fields, children: childrenSchema });
// Schema.Union reports every member's issues, so one wrong field would also ask for the fields of other part shapes.
const Node: Schema.Codec<NodeShape> = Schema.declareConstructor<NodeShape>()(
  [Text, LinkNode, ElementNode],
  ([text, link, element]) => (input, _ast, options) => {
    if (Predicate.isObject(input) && Object.hasOwn(input, "text")) return SchemaParser.decodeUnknownEffect(text)(input, options);
    if (Predicate.isObject(input) && input.tag === "a") return SchemaParser.decodeUnknownEffect(link)(input, options);
    return SchemaParser.decodeUnknownEffect(element)(input, options);
  },
);

export const Body = Schema.Array(Node);
export type BodyNode = typeof Body.Type[number];
export type BodyTag = Tag;

const phrasing = [...inline, "a", "text"] as const;
const noLink = [...inline, "text"] as const;
const flow = [...prose, "h2", "section"] as const;
const allowedChildren: Readonly<Record<Tag | "body", readonly (Tag | "text")[]>> = {
  body: flow,
  section: [...prose, "h2", "h3"],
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
  figure: ["p", "pre", "table", "figcaption"],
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

function linkIssue(href: string, records: RecordLinks, insideLink: boolean): string | undefined {
  if (insideLink) return "Move the inner link outside the outer link.";
  if (isEvidenceLink(href) && !records.evidence.has(href.slice("#evidence-".length))) {
    return `Add the evidence record for ${href} or fix the link.`;
  }
  if (isQuestionLink(href) && !records.questions.has(href.slice("#question-".length))) {
    return `Add the question record for ${href} or fix the link.`;
  }
}

type Location = { readonly parent: Tag | "body"; readonly path: readonly number[]; readonly insideLink: boolean };

function partIssue(node: BodyNode, location: Location, records: RecordLinks): string | undefined {
  if (location.path.length > maxBodyDepth) return `Limit nesting to ${maxBodyDepth} levels.`;
  const tag = "tag" in node ? node.tag : "text";
  if (!allowedChildren[location.parent].includes(tag)) {
    const part = tag === "text" ? "text" : `<${tag}>`;
    return `Move ${part} out of <${location.parent}> or use an allowed part there.`;
  }
  if ("tag" in node && node.tag === "a") return linkIssue(node.href, records, location.insideLink);
}

export function checkBody(body: readonly BodyNode[], records: RecordLinks): readonly BodyIssue[] {
  if (!body.length) return [{ path: [], fix: "Add a report part, such as <p>." }];
  const issues: BodyIssue[] = [];
  function visit(nodes: readonly BodyNode[], location: Location): void {
    for (const [index, node] of nodes.entries()) {
      const path = [...location.path, index];
      const fix = partIssue(node, { ...location, path }, records);
      if (fix) issues.push({ path, fix });
      if (!("tag" in node) || path.length > maxBodyDepth) continue;
      visit(node.children, { parent: node.tag, path, insideLink: location.insideLink || node.tag === "a" });
      const tableFix = node.tag === "table" ? tableIssue(node.children) : undefined;
      if (tableFix) issues.push({ path, fix: tableFix });
    }
  }
  visit(body, { parent: "body", path: [], insideLink: false });
  return issues;
}

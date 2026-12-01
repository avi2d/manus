import { fromMarkdown } from "mdast-util-from-markdown";
import { Fragment, type ReactElement, type ReactNode } from "react";
import { isWebLink } from "./markdown.ts";

type Node = ReturnType<typeof fromMarkdown>["children"][number];

function renderList(node: Extract<Node, { type: "list" }>, inline: boolean): ReactNode {
  if (inline) return node.children.map((item, index) =>
    <Fragment key={item.position?.start.offset ?? index}>{index === 0 ? "" : " · "}{render(item, true)}</Fragment>);
  const items = renderNodes(node.children, false);
  return node.ordered ? <ol start={node.start ?? 1}>{items}</ol> : <ul>{items}</ul>;
}

function render(node: Node, inline: boolean): ReactNode {
  const children = () => "children" in node ? renderNodes(node.children, inline) : null;
  switch (node.type) {
    case "paragraph": return inline ? children() : <p>{children()}</p>;
    case "text":
    case "html": return node.value;
    case "break": return inline ? " " : <br />;
    case "emphasis": return <em>{children()}</em>;
    case "strong": return <strong>{children()}</strong>;
    case "inlineCode": return <code>{node.value}</code>;
    case "code": return inline ? node.value : <pre><code>{node.value}</code></pre>;
    case "list": return renderList(node, inline);
    case "listItem": return inline ? children() : <li>{children()}</li>;
    case "link":
      return inline || !isWebLink(node.url) ? children() : <a className="text-link" href={node.url}>{children()}</a>;
    case "blockquote":
    case "definition":
    case "delete":
    case "footnoteDefinition":
    case "footnoteReference":
    case "heading":
    case "image":
    case "imageReference":
    case "linkReference":
    case "table":
    case "tableCell":
    case "tableRow":
    case "thematicBreak":
    case "yaml":
      return null;
  }
}

function renderNodes(nodes: readonly Node[], inline: boolean): ReactNode {
  return nodes.map((node, index) =>
    <Fragment key={node.position?.start.offset ?? index}>{inline && index > 0 && node.type === "paragraph" ? " " : null}
      {render(node, inline)}</Fragment>);
}

function plain(node: Node): string {
  if ("value" in node && typeof node.value === "string") return node.value;
  if ("children" in node) return node.children.map(plain).join(node.type === "list" ? " · " : "");
  return node.type === "break" ? " " : "";
}

export function markdownTitle(text: string): string {
  return fromMarkdown(text).children.map(plain).join(" ");
}

export function Markdown({ text, inline = false }: { readonly text: string; readonly inline?: boolean }): ReactElement {
  const content = renderNodes(fromMarkdown(text).children, inline);
  return inline ? <>{content}</> : <div className="markdown min-w-0">{content}</div>;
}

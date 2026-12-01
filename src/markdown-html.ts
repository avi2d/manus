import { fromMarkdown } from "mdast-util-from-markdown";
import { isWebLink } from "./markdown.ts";

type Node = ReturnType<typeof fromMarkdown>["children"][number];

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function renderList(node: Extract<Node, { type: "list" }>, label: boolean): string {
  const items = node.children.map((item) => render(item, label));
  if (label) return items.join(" · ");
  if (!node.ordered) return `<ul>${items.join("")}</ul>`;
  return `<ol start="${node.start ?? 1}">${items.join("")}</ol>`;
}

function render(node: Node, label: boolean): string {
  const children = () => ("children" in node ? node.children.map((child) => render(child, label)).join("") : "");
  switch (node.type) {
    case "paragraph": return label ? children() : `<p>${children()}</p>`;
    case "text":
    case "html": return escapeHtml(node.value);
    case "break": return label ? " " : "<br>";
    case "emphasis": return `<em>${children()}</em>`;
    case "strong": return `<strong>${children()}</strong>`;
    case "inlineCode": return `<code>${escapeHtml(node.value)}</code>`;
    case "code": return label ? escapeHtml(node.value) : `<pre><code>${escapeHtml(node.value)}</code></pre>`;
    case "list": return renderList(node, label);
    case "listItem":
      return label ? node.children.map((child) => render(child, label)).join(" ") : `<li>${children()}</li>`;
    case "link":
      return label || !isWebLink(node.url) ? children() : `<a href="${escapeHtml(node.url)}">${children()}</a>`;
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
      return "";
  }
}

export function markdown(text: string): string {
  return fromMarkdown(text).children.map((node) => render(node, false)).join("");
}

export function markdownLabel(text: string): string {
  return fromMarkdown(text).children.map((node) => render(node, true)).join(" ");
}

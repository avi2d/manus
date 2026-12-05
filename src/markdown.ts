import { Schema } from "effect";
import { fromMarkdown } from "mdast-util-from-markdown";
import { paragraphIssue, sourceLinkFix } from "./report-prose.ts";

type Root = ReturnType<typeof fromMarkdown>;
const allowedNodes = new Set([
  "root", "paragraph", "text", "break", "emphasis", "strong",
  "list", "listItem", "inlineCode", "code", "link",
]);

export function isWebLink(url: string): boolean {
  return /^https?:\/\//iu.test(url) && URL.canParse(url);
}

type MarkdownNode = Root | Root["children"][number];

function paragraphText(node: MarkdownNode): string {
  if ("value" in node) return node.value;
  if ("children" in node) return node.children.map(paragraphText).join("");
  return node.type === "break" ? " " : "";
}

function reportMarkdown(mainText: boolean) {
  return Schema.String.check(
    Schema.isPattern(/\S/u, { message: "Expected non-blank text" }),
    Schema.makeFilter((text: string) => markdownIssue(text, mainText)),
  );
}

function markdownIssue(text: string, mainText: boolean): string | undefined {
  const remaining: MarkdownNode[] = [fromMarkdown(text)];
  while (remaining.length > 0) {
    const node = remaining.pop();
    if (node === undefined) break;
    const issue = markdownNodeIssue(node, mainText);
    if (issue) return issue;
    if ("children" in node) {
      for (const child of node.children) remaining.push(child);
    }
  }
}

function markdownNodeIssue(node: MarkdownNode, mainText: boolean): string | undefined {
  if (node.type === "html") return "Raw HTML is not allowed";
  if (!allowedNodes.has(node.type)) return `Markdown does not allow ${node.type}`;
  if (node.type === "link") {
    if (mainText) return sourceLinkFix;
    if (!isWebLink(node.url)) return "Markdown links must use an absolute HTTP or HTTPS URL";
  }
  if (mainText && node.type === "paragraph") return paragraphIssue(paragraphText(node));
}

export const Markdown = reportMarkdown(false);
export const MainText = reportMarkdown(true);

import { Schema } from "effect";
import { fromMarkdown } from "mdast-util-from-markdown";

type Root = ReturnType<typeof fromMarkdown>;
const allowedNodes = new Set([
  "root", "paragraph", "text", "break", "emphasis", "strong",
  "list", "listItem", "inlineCode", "code", "link",
]);

export function isWebLink(url: string): boolean {
  return /^https?:\/\//iu.test(url) && URL.canParse(url);
}

export const Markdown = Schema.String.check(
  Schema.isPattern(/\S/u, { message: "Expected non-blank text" }),
  Schema.makeFilter((text: string) => {
    const remaining: Array<Root | Root["children"][number]> = [fromMarkdown(text)];
    while (remaining.length > 0) {
      const node = remaining.pop();
      if (node === undefined) break;
      if (node.type === "html") return "Raw HTML is not allowed";
      if (!allowedNodes.has(node.type)) return `Markdown does not allow ${node.type}`;
      if (node.type === "link" && !isWebLink(node.url)) {
        return "Markdown links must use an absolute HTTP or HTTPS URL";
      }
      if ("children" in node) {
        for (const child of node.children) remaining.push(child);
      }
    }
    return undefined;
  }),
);

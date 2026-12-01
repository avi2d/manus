import { Result } from "effect";
import { acceptsText, elementTag, isBodyLink, maxBodyDepth, type BodyNode, type BodyTag } from "./body-parts.ts";

type Body = { readonly nodes: readonly BodyNode[]; readonly offsets: ReadonlyMap<BodyNode, number> };
type BodyProblem = { readonly offset: number; readonly fix: string };
type Frame = (
  { readonly tag: "a"; readonly href: string } | { readonly tag: Exclude<BodyTag, "a"> }
) & { readonly offset: number; readonly children: BodyNode[] };

const entities: Readonly<Record<string, string>> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'",
};

function decodeText(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|apos|#39);/gu, (entity) => entities[entity] ?? entity);
}

function readLink(tag: string, attrs: string, offset: number): Result.Result<string | undefined, BodyProblem> {
  let href: string | undefined;
  const attribute = /\s+([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/gyu;
  while (attribute.lastIndex < attrs.length) {
    const start = attribute.lastIndex;
    if (!/\S/u.test(attrs.slice(start))) break;
    const match = attribute.exec(attrs);
    if (!match) return Result.fail({ offset: offset + start, fix: `Remove the malformed attribute from <${tag}>.` });
    const [, name, doubleQuoted, singleQuoted] = match;
    const at = offset + start + (match[0].search(/\S/u));
    if (tag !== "a" || name !== "href") {
      return Result.fail({ offset: at, fix: `Remove ${name} from <${tag}>; that attribute is not allowed.` });
    }
    if (href !== undefined) return Result.fail({ offset: at, fix: "Keep exactly one href on <a>." });
    const value = doubleQuoted ?? singleQuoted;
    if (value === undefined) return Result.fail({ offset: at, fix: "Put the href value in quotes." });
    href = decodeText(value);
    if (!isBodyLink(href)) {
      return Result.fail({
        offset: at,
        fix: "Use an absolute HTTP or HTTPS URL without credentials, or link to a record.",
      });
    }
  }
  return Result.succeed(href);
}

type Builder = {
  readonly stack: Frame[];
  readonly append: (node: BodyNode, offset: number) => void;
};

function closeTag(builder: Builder, tag: BodyTag, attrs: string, offset: number): BodyProblem | undefined {
  const current = builder.stack.at(-1);
  if (attrs.trim()) return { offset, fix: `Write </${tag}> without attributes.` };
  if (!current) return { offset, fix: `Remove </${tag}>; no matching tag is open.` };
  if (current.tag !== tag) return { offset, fix: `Close <${current.tag}> before </${tag}>.` };
  builder.stack.pop();
  builder.append(current.tag === "a"
    ? { tag: current.tag, href: current.href, children: current.children }
    : { tag: current.tag, children: current.children }, current.offset);
}

function openTag(builder: Builder, tag: BodyTag, attrs: string, offset: number): BodyProblem | undefined {
  const link = readLink(tag, attrs, offset + 1 + tag.length);
  if (Result.isFailure(link)) return link.failure;
  if (tag === "br") {
    builder.append({ tag, children: [] }, offset);
    return;
  }
  if (builder.stack.length >= maxBodyDepth) return { offset, fix: `Limit nesting to ${maxBodyDepth} levels.` };
  const frame = { offset, children: [] };
  if (tag === "a") {
    if (link.success === undefined) return { offset, fix: "Add a quoted href to <a>." };
    builder.stack.push({ ...frame, tag, href: link.success });
  } else {
    builder.stack.push({ ...frame, tag });
  }
}

function parsePart(builder: Builder, match: RegExpExecArray): BodyProblem | undefined {
  const [, content, closing, originalTag, attrs = ""] = match;
  const offset = match.index;
  if (content !== undefined) {
    const firstText = content.search(/\S/u);
    if (acceptsText(builder.stack.at(-1)?.tag ?? "body") || firstText >= 0) {
      builder.append({ text: decodeText(content) }, offset + Math.max(0, firstText));
    }
    return;
  }
  const tag = originalTag?.toLowerCase() ?? "";
  if (tag !== "a" && !elementTag(tag)) return { offset, fix: `Remove <${tag}>; it is not a report part.` };
  return closing ? closeTag(builder, tag, attrs, offset) : openTag(builder, tag, attrs, offset);
}

export function parseHtmlBody(source: string): Result.Result<Body, BodyProblem> {
  const stack: Frame[] = [];
  const nodes: BodyNode[] = [];
  const offsets = new Map<BodyNode, number>();
  const builder: Builder = { stack, append: (node, offset) => {
    (stack.at(-1)?.children ?? nodes).push(node);
    offsets.set(node, offset);
  } };
  const token = /([^<]+)|<(\/?)([a-z][a-z0-9-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/gyiu;
  while (token.lastIndex < source.length) {
    const offset = token.lastIndex;
    const match = token.exec(source);
    if (!match) return Result.fail({ offset, fix: "Use a report tag or write &lt; for a literal <." });
    const issue = parsePart(builder, match);
    if (issue) return Result.fail(issue);
  }
  const unclosed = stack.at(-1);
  if (unclosed) return Result.fail({ offset: unclosed.offset, fix: `Add </${unclosed.tag}> to close this part.` });
  return Result.succeed({ nodes, offsets });
}

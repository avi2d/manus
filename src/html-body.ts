import { Result } from "effect";
import { acceptsText, elementTag, isBodyLink, maxBodyDepth, type BodyNode, type BodyTag } from "./body-parts.ts";

type Body = { readonly nodes: readonly BodyNode[]; readonly offsets: ReadonlyMap<BodyNode, number> };
type BodyProblem = { readonly offset: number; readonly fix: string };
type Frame = (
  { readonly tag: "a"; readonly href: string } |
  {
    readonly tag: "diagram";
    readonly notation: string;
    readonly title: string;
    readonly description: string;
    readonly evidence: string;
    source: string;
  } |
  { readonly tag: Exclude<BodyTag, "a" | "diagram"> }
) & { readonly offset: number; readonly children: BodyNode[] };

const entities: Readonly<Record<string, string>> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'",
};

function decodeText(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|apos|#39);/gu, (entity) => entities[entity] ?? entity);
}

function entityProblems(text: string, offset: number): BodyProblem[] {
  return [...text.matchAll(/&(?:#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/giu)]
    .filter(([entity]) => !Object.hasOwn(entities, entity))
    .map(({ 0: entity, index }) => ({
      offset: offset + index,
      fix: `Write the character for ${entity} itself, or write &amp; for a literal &.`,
    }));
}

type Builder = {
  readonly stack: Frame[];
  readonly problems: BodyProblem[];
  readonly refused: Map<string, number>;
  readonly append: (node: BodyNode, offset: number) => void;
};

function readHref(builder: Builder, tag: string, attrs: string, offset: number): string | undefined {
  let href: string | undefined;
  const attribute = /\s+([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gyu;
  while (/\S/u.test(attrs.slice(attribute.lastIndex))) {
    const start = attribute.lastIndex;
    const match = attribute.exec(attrs);
    if (!match) {
      builder.problems.push({ offset: offset + start, fix: `Remove the malformed attribute from <${tag}>.` });
      return href;
    }
    const [text, name, doubleQuoted, singleQuoted] = match;
    const at = offset + start + text.search(/\S/u);
    const value = doubleQuoted ?? singleQuoted;
    if (tag !== "a" || name !== "href") {
      builder.problems.push({ offset: at, fix: `Remove ${name} from <${tag}>; that attribute is not allowed.` });
    } else if (href !== undefined) {
      builder.problems.push({ offset: at, fix: "Keep exactly one href on <a>." });
    } else if (value === undefined) {
      href = "";
      builder.problems.push({ offset: at, fix: "Put the href value in quotes." });
    } else {
      href = decodeText(value);
      const unknown = entityProblems(value, offset + start + text.length - value.length - 1);
      if (unknown.length) builder.problems.push(...unknown);
      else if (!isBodyLink(href)) {
        builder.problems.push({
          offset: at,
          fix: "Use an absolute HTTP or HTTPS URL without credentials, or link to a record.",
        });
      }
    }
  }
  return href;
}

function readDiagramAttrs(builder: Builder, attrs: string, offset: number): {
  readonly notation: string; readonly title: string; readonly description: string; readonly evidence: string;
} {
  const found: { notation?: string; title?: string; description?: string; evidence?: string } = {};
  const attribute = /\s+([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gyu;
  while (/\S/u.test(attrs.slice(attribute.lastIndex))) {
    const start = attribute.lastIndex;
    const match = attribute.exec(attrs);
    if (!match) {
      builder.problems.push({ offset: offset + start, fix: "Remove the malformed attribute from <diagram>." });
      break;
    }
    const [text, name, doubleQuoted, singleQuoted] = match;
    const at = offset + start + text.search(/\S/u);
    const value = doubleQuoted ?? singleQuoted;
    if (name !== "notation" && name !== "title" && name !== "description" && name !== "evidence") {
      builder.problems.push({ offset: at, fix: `Remove ${name} from <diagram>; that attribute is not allowed.` });
    } else if (found[name] !== undefined) {
      builder.problems.push({ offset: at, fix: `Keep exactly one ${name} on <diagram>.` });
    } else if (value === undefined) {
      found[name] = "";
      builder.problems.push({ offset: at, fix: `Put the ${name} value in quotes.` });
    } else {
      found[name] = decodeText(value);
      builder.problems.push(...entityProblems(value, offset + start + text.length - value.length - 1));
    }
  }
  for (const name of ["notation", "title", "description"] as const) {
    if (found[name] === undefined) builder.problems.push({ offset, fix: `Add a quoted ${name} to <diagram>.` });
  }
  return {
    notation: found.notation ?? "",
    title: found.title ?? "",
    description: found.description ?? "",
    evidence: found.evidence ?? "",
  };
}

function closeFrame(builder: Builder, frame: Frame): void {
  if (frame.tag === "diagram") {
    const evidenceIds = frame.evidence.trim().split(/\s+/u).filter((id) => id.length > 0);
    builder.append({
      tag: frame.tag,
      notation: frame.notation,
      source: frame.source.trim(),
      title: frame.title,
      description: frame.description,
      ...(evidenceIds.length > 0 ? { evidenceIds } : {}),
    }, frame.offset);
    return;
  }
  builder.append(frame.tag === "a"
    ? { tag: frame.tag, href: frame.href, children: frame.children }
    : { tag: frame.tag, children: frame.children }, frame.offset);
}

function closeTag(builder: Builder, tag: BodyTag, attrs: string, offset: number): void {
  if (attrs.trim()) builder.problems.push({ offset, fix: `Write </${tag}> without attributes.` });
  const open = builder.stack.findLastIndex((frame) => frame.tag === tag);
  if (open < 0) {
    builder.problems.push({ offset, fix: `Remove </${tag}>; no matching tag is open.` });
    return;
  }
  const current = builder.stack.at(-1);
  if (current && current.tag !== tag) builder.problems.push({ offset, fix: `Close <${current.tag}> before </${tag}>.` });
  while (builder.stack.length > open) {
    const frame = builder.stack.pop();
    if (frame) closeFrame(builder, frame);
  }
}

function openDiagramTag(
  builder: Builder,
  attrs: string,
  selfClosed: boolean,
  attrsAt: number,
  offset: number,
): void {
  const seen = readDiagramAttrs(builder, attrs, attrsAt);
  const diagram: Frame = { tag: "diagram", offset, children: [], source: "", ...seen };
  if (builder.stack.at(-1)?.tag === "diagram") {
    builder.problems.push({ offset, fix: "Move <diagram> out of <diagram> or write &lt; for a literal <." });
  }
  if (selfClosed) {
    closeFrame(builder, diagram);
    return;
  }
  if (builder.stack.length === maxBodyDepth) builder.problems.push({ offset, fix: `Limit nesting to ${maxBodyDepth} levels.` });
  builder.stack.push(diagram);
}

function openTag(builder: Builder, tag: BodyTag, attrs: string, offset: number): void {
  const attrsAt = offset + 1 + tag.length;
  const slash = /(?<=^|[\s"'])\/\s*$/u.exec(attrs);
  if (slash) {
    builder.problems.push({
      offset: attrsAt + slash.index,
      fix: tag === "br" ? "Write <br> without a slash." : `Close <${tag}> with </${tag}> instead of a slash.`,
    });
  }
  if (tag === "diagram") {
    openDiagramTag(builder, slash ? attrs.slice(0, slash.index) : attrs, slash !== null, attrsAt, offset);
    return;
  }
  const href = readHref(builder, tag, slash ? attrs.slice(0, slash.index) : attrs, attrsAt);
  if (tag === "a" && href === undefined) builder.problems.push({ offset, fix: "Add a quoted href to <a>." });
  const frame: Frame = tag === "a" ? { tag, href: href ?? "", offset, children: [] } : { tag, offset, children: [] };
  if (builder.stack.at(-1)?.tag === "diagram") {
    builder.problems.push({ offset, fix: `Move <${tag}> out of <diagram> or write &lt; for a literal <.` });
  }
  if (tag === "br" || slash) {
    closeFrame(builder, frame);
    return;
  }
  if (builder.stack.length === maxBodyDepth) builder.problems.push({ offset, fix: `Limit nesting to ${maxBodyDepth} levels.` });
  builder.stack.push(frame);
}

function refuseTag(builder: Builder, tag: string, closing: boolean, offset: number): void {
  const open = builder.refused.get(tag) ?? 0;
  if (closing && open > 0) {
    builder.refused.set(tag, open - 1);
    return;
  }
  if (!closing) builder.refused.set(tag, open + 1);
  builder.problems.push({ offset, fix: `Remove <${closing ? "/" : ""}${tag}>; it is not a report part.` });
}

function parsePart(builder: Builder, match: RegExpExecArray): void {
  const [, content, closing, originalTag, attrs = ""] = match;
  const offset = match.index;
  if (content !== undefined) {
    builder.problems.push(...entityProblems(content, offset));
    const top = builder.stack.at(-1);
    if (top?.tag === "diagram") {
      top.source += decodeText(content);
      return;
    }
    const firstText = content.search(/\S/u);
    if (acceptsText(top?.tag ?? "body") || firstText >= 0) {
      builder.append({ text: decodeText(content) }, offset + Math.max(0, firstText));
    }
    return;
  }
  const tag = originalTag?.toLowerCase() ?? "";
  if (tag !== "a" && !elementTag(tag)) refuseTag(builder, tag, Boolean(closing), offset);
  else if (closing) closeTag(builder, tag, attrs, offset);
  else openTag(builder, tag, attrs, offset);
}

export function parseHtmlBody(source: string): Result.Result<Body, readonly BodyProblem[]> {
  const stack: Frame[] = [];
  const nodes: BodyNode[] = [];
  const offsets = new Map<BodyNode, number>();
  const problems: BodyProblem[] = [];
  const builder: Builder = { stack, problems, refused: new Map(), append: (node, offset) => {
    (stack.at(-1)?.children ?? nodes).push(node);
    offsets.set(node, offset);
  } };
  const token = /([^<]+)|<(\/?)([a-z][a-z0-9-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/gyiu;
  while (token.lastIndex < source.length) {
    const offset = token.lastIndex;
    const match = token.exec(source);
    if (match) {
      parsePart(builder, match);
    } else {
      problems.push({ offset, fix: "Use a report tag or write &lt; for a literal <." });
      token.lastIndex = offset + 1;
    }
  }
  for (const unclosed of stack) problems.push({ offset: unclosed.offset, fix: `Add </${unclosed.tag}> to close this part.` });
  if (problems.length) return Result.fail(problems.toSorted((a, b) => a.offset - b.offset));
  return Result.succeed({ nodes, offsets });
}

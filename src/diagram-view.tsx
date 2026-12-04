import { useId, type ReactElement } from "react";
import { Markdown, markdownTitle } from "./markdown-view.tsx";
import { Disclosure, Link } from "./page-ui.tsx";
import type { DiagramNotation } from "./schema.ts";

export type DiagramAssets = {
  readonly images: ReadonlyMap<string, string>;
  readonly errors: ReadonlyMap<string, string>;
  readonly downloads?: ReadonlyMap<string, { readonly href: string; readonly file: string }>;
};

type Diagram = {
  readonly notation: DiagramNotation;
  readonly title: string;
  readonly description: string;
  readonly source: string;
};

export function DiagramFigure({ diagram, id, name, assets }: {
  readonly diagram: Diagram;
  readonly id?: string;
  readonly name: string;
  readonly assets: DiagramAssets | undefined;
}): ReactElement {
  const { title, source, description, notation } = diagram;
  const alt = markdownTitle(title);
  const descriptionId = useId();
  const image = assets?.images.get(name);
  const error = assets?.errors.get(name);
  const download = assets?.downloads?.get(name);
  return <figure className="diagram-figure" id={id} tabIndex={id ? -1 : undefined}>
    <figcaption><Markdown text={title} inline /></figcaption>
    {error !== undefined ? <p role="alert">Diagram "{name}" did not render: {error}</p> : null}
    {image === undefined ? null : notation === "excalidraw"
      ? <div className="diagram-preview"><img src={image} alt={alt} aria-describedby={descriptionId} /></div>
      : <div className="diagram-picture" role="region" aria-label={alt + " diagram"} tabIndex={0}>
        <img src={image} alt={alt} aria-describedby={descriptionId} />
      </div>}
    <div id={descriptionId}><Markdown text={description} /></div>
    {download === undefined ? null : <ul role="list" className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
      <li><Link href={download.href} download={download.file}>Download .excalidraw</Link></li>
      {image !== undefined && !image.startsWith("data:") ? <li><Link href={image}>View full size</Link></li> : null}
    </ul>}
    {notation === "mermaid" || download === undefined
      ? <Disclosure label="Source"><pre><code>{source}</code></pre></Disclosure>
      : null}
  </figure>;
}

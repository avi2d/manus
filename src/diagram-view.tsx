import { useId, type ReactElement, type ReactNode } from "react";
import { Markdown, markdownTitle } from "./markdown-view.tsx";
import { Disclosure, Link } from "./page-ui.tsx";
import type { DiagramNotation } from "./diagram-notation.ts";

type SceneDownload = { readonly href: string; readonly file: string };

export type DiagramAssets = {
  readonly images: ReadonlyMap<string, string>;
  readonly errors: ReadonlyMap<string, string>;
  readonly downloads?: ReadonlyMap<string, SceneDownload>;
};

type Diagram = {
  readonly notation: DiagramNotation;
  readonly title: string;
  readonly description: string;
  readonly source: string;
};

function DiagramLinks({ download, fullSize, reviewNoteHref }: {
  readonly download: SceneDownload | undefined;
  readonly fullSize: string | undefined;
  readonly reviewNoteHref: string | undefined;
}) {
  if (download === undefined && reviewNoteHref === undefined) return null;
  return <ul role="list" className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
    {download === undefined ? null : <li><Link href={download.href} download={download.file}>Download .excalidraw</Link></li>}
    {fullSize === undefined ? null : <li><Link href={fullSize}>View full size</Link></li>}
    {reviewNoteHref === undefined ? null : <li><Link href={reviewNoteHref}>Add review note</Link></li>}
  </ul>;
}

export function DiagramFigure({ diagram, id, name, assets, markers, reviewNoteHref }: {
  readonly diagram: Diagram;
  readonly id?: string;
  readonly name: string;
  readonly assets: DiagramAssets | undefined;
  readonly markers?: ReactNode;
  readonly reviewNoteHref?: string | undefined;
}): ReactElement {
  const { title, source, description, notation } = diagram;
  const alt = markdownTitle(title);
  const descriptionId = useId();
  const image = assets?.images.get(name);
  const error = assets?.errors.get(name);
  const download = assets?.downloads?.get(name);
  const fullSize = download !== undefined && image !== undefined && !image.startsWith("data:") ? image : undefined;
  return <figure className="diagram-figure" id={id} tabIndex={id ? -1 : undefined}>
    <figcaption><Markdown text={title} inline />{markers}</figcaption>
    {error !== undefined ? <p role="alert">Diagram "{name}" did not render: {error}</p> : null}
    {image === undefined ? null : fullSize !== undefined
      ? <div className="diagram-picture diagram-fit">
        <img src={image} alt={alt} aria-describedby={descriptionId} />
      </div>
      : <div className="diagram-picture" role="region" aria-label={alt + " diagram"} tabIndex={0}>
        <img src={image} alt={alt} aria-describedby={descriptionId} />
      </div>}
    <div id={descriptionId}><Markdown text={description} /></div>
    <DiagramLinks download={download} fullSize={fullSize} reviewNoteHref={reviewNoteHref} />
    {notation === "mermaid" || download === undefined
      ? <Disclosure label="Source"><pre><code>{source}</code></pre></Disclosure>
      : null}
  </figure>;
}

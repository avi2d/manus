import type { ReactElement } from "react";
import { Markdown, markdownTitle } from "./markdown-view.tsx";
import { Disclosure } from "./page-ui.tsx";

export type DiagramAssets = {
  readonly images: ReadonlyMap<string, string>;
  readonly errors: ReadonlyMap<string, string>;
};

export function DiagramFigure({ title, source, description, id, name, image, error }: {
  readonly title: string; readonly source: string; readonly description: string; readonly id?: string | undefined;
  readonly name?: string | undefined; readonly image?: string | undefined; readonly error?: string | undefined;
}): ReactElement {
  const alt = markdownTitle(title);
  return <figure className="diagram-figure" id={id} tabIndex={id ? -1 : undefined}>
    <figcaption><Markdown text={title} inline /></figcaption>
    {error !== undefined ? <p role="alert">Diagram "{name ?? "diagram"}" did not render: {error}</p> : null}
    {image !== undefined ? <div className="diagram-picture" role="region" aria-label={alt + " diagram"} tabIndex={0}>
      <img src={image} alt={alt} />
    </div> : null}
    <Markdown text={description} />
    <Disclosure label="Source"><pre><code>{source}</code></pre></Disclosure>
  </figure>;
}

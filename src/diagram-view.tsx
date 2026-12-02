import type { ReactElement } from "react";
import { Markdown } from "./markdown-view.tsx";

export function DiagramFigure({ title, source, description, id }: {
  readonly title: string; readonly source: string; readonly description: string; readonly id?: string;
}): ReactElement {
  return <figure id={id} tabIndex={id ? -1 : undefined}>
    <figcaption><Markdown text={title} inline /></figcaption>
    <pre><code>{source}</code></pre>
    <Markdown text={description} />
  </figure>;
}

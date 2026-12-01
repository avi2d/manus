import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Report } from "./board.ts";
import { Markdown } from "./markdown-view.tsx";
import { Card, CardContent } from "./ui.tsx";

const frame = "mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8";

function ManusMark() {
  return <span className="grid size-7 place-items-center rounded-md bg-primary text-primary-foreground" aria-hidden="true">
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h3" />
    </svg>
  </span>;
}

export function page(title: string, content: ReactNode): string {
  return renderToStaticMarkup(<html lang="en">
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="color-scheme" content="light dark" />
      <title>{title + " | manus"}</title>
      <link rel="stylesheet" href="/board.css" />
    </head>
    <body>
      <a href="#main" className="sr-only z-10 rounded-md bg-card px-3 py-2 focus:not-sr-only focus:absolute focus:top-2 focus:left-2">
        Skip to content
      </a>
      <header className="border-b">
        <div className={frame + " flex min-h-14 flex-wrap items-center gap-x-5 gap-y-2 py-2"}>
          <span className="flex items-center gap-2 text-sm font-semibold tracking-tight"><ManusMark />manus</span>
          <nav aria-label="Main navigation">
            <a className="rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground" href="/">Reports</a>
          </nav>
        </div>
      </header>
      <main id="main" className={frame + " py-7 sm:py-10"} tabIndex={-1}>{content}</main>
    </body>
  </html>);
}

export function Link({ href, children }: { readonly href: string; readonly children: ReactNode }): ReactElement {
  return <a className="text-link" href={href}>{children}</a>;
}

export function Field({ label, children }: { readonly label: ReactNode; readonly children: ReactNode }): ReactElement {
  return <div className="min-w-0 space-y-0.5">
    <dt className="text-sm font-medium text-muted-foreground">{label}</dt>
    <dd>{children}</dd>
  </div>;
}

export function TextField({ label, text }: { readonly label: ReactNode; readonly text: string }): ReactElement {
  return <Field label={label}><Markdown text={text} /></Field>;
}

export function Actor({ value }: { readonly value: Report["author"] }): ReactElement {
  return <><Markdown text={value.name} inline /> <span className="text-muted-foreground">({value.kind})</span></>;
}

export function Section({ id, title, children }: { readonly id: string; readonly title: string; readonly children: ReactNode }): ReactElement {
  return <section aria-labelledby={id} className="min-w-0 space-y-3">
    <h2 id={id} className="text-xl font-semibold tracking-tight">{title}</h2>
    {children}
  </section>;
}

export function Subsection({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactElement {
  return <div className="space-y-2">
    <h3 className="font-semibold">{title}</h3>
    {children}
  </div>;
}

export function Empty({ children }: { readonly children: string }): ReactElement {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

export function RecordCard({ children, id }: { readonly children: ReactNode; readonly id?: string }): ReactElement {
  return <Card id={id} tabIndex={id ? -1 : undefined} className="min-w-0 gap-4 py-4">
    <CardContent className="space-y-3 px-4 sm:px-5">{children}</CardContent>
  </Card>;
}

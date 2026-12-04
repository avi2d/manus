---
kind: how-to
---
# Change board components

From the repository root, preview the files the shadcn CLI would add:

```sh
bun run ui:add button --dry-run
```

Replace `button` with the component name and omit `--dry-run` to write the files.
The CLI uses [`components.json`](../components.json) to place them in `src/components/ui/`.
Keep the exports you use and give each exported component a return type so it passes `bun run lint`.

The board sends HTML and CSS without client scripts.
Use `NativeSelect` for a dropdown and native radio inputs inside a `FieldSet` for a choice.
Open the [local board](open-the-local-board.md) and submit the form by keyboard to check the result.
For changes to the shared report view, open an offline export as well.
It uses the same view without forms.

Change the light Saffron tokens in [`src/board.css`](../src/board.css).
Use the token names in component classes so the board and the export share the palette.

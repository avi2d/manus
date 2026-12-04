---
kind: how-to
---
# Change board components

The board sends HTML and CSS without client scripts.
Use `NativeSelect` for a dropdown and native radio inputs inside a `FieldSet` for a choice.
Use the token names from [`src/board.css`](../src/board.css) in component classes so the board and the export share the light Saffron palette.

From the repository root:

1. Preview the files the shadcn CLI would add:

   ```sh
   bun run ui:add button --dry-run
   ```

   Replace `button` with the component name.

2. Run the same command without `--dry-run` to write the files.
   The CLI uses [`components.json`](../components.json) to place them in `src/components/ui/`.

3. Keep the exports you use and give each exported component a return type so it passes `bun run lint`.

4. Open the [local board](open-the-local-board.md) and submit the form by keyboard to check the result.

5. For changes to the shared report view, open an offline export as well.
   It uses the same view without forms.

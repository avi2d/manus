---
kind: how-to
---
# Write a decision brief

Use a brief when the reader needs to understand a finding and decide what to do next.

Start with the [five required fields](file-format.md#reports) in the records.
Give the reader only what they need to answer the clear ask.
For each decision, write one question, the outcome of each option, and a recommendation with its reason.
Use a question record for the options so the reader can respond on the board.
If there is no decision, keep the Clear ask section and say “For information, nothing to decide.”

1. **Context first.** Open the body with a list of short theses, one sentence per item.
   Bold the key word or phrase in each thesis so the reader can scan the list.
   Keep only the facts that change the decision.
2. **Visualization over text.** Show the main point in an Excalidraw or Mermaid diagram right after the theses.
   Use a picture to show what leads to what, where options diverge, or what changes.
   Give arrows meaningful labels where the relationship is not obvious.
   Use a vertical flow if a wide diagram needs sideways scrolling or makes labels too small on a phone.
   Give the diagram a title and a text description that makes the same point.
3. **Keep detail short.** Put checks, evidence, and limits after the opening.
   Link to the source rather than repeating it.
4. **Check the result.** Run `manus validate <file>` and open the brief on the board.
   Check that the main diagram appears as a picture before the detail and that its labels are readable.

## Add or revise an Excalidraw diagram

1. Draw the figure in Excalidraw and save it as an `.excalidraw` file.
   Use Excalifont for labels and stay within the [supported scene fields and limits](report-body.md#excalidraw-scenes).
2. In an HTML brief, paste the file's JSON inside a `<diagram notation="excalidraw">` tag with a `title` and `description`.
   Write `&amp;` for a literal ampersand and `&lt;` for a literal less-than sign.
   In a JSON brief, put the scene JSON in the diagram's `source` string, not in a nested object.
3. To revise a published diagram, choose **Download .excalidraw** on the figure and open the file in Excalidraw.
   Save the edited file and replace the scene in a copy of the report.
   Keep the same `reportId`, raise the report's `version`, and update the description if the point changes.
4. Run `manus validate <file>`, then run `manus publish <file> <dir>` to add the revision.
   Restart the board and open the new revision.
   Check the figure at 1280 and 390 CSS pixels, and open **View full size**.

The [desk lamp timer brief](../examples/briefs/lamp-excalidraw.html) contains a complete scene with two boxes and a bound arrow.

## Related topics

- [Example: Retry an interrupted CSV export](../examples/briefs/export-retry.html)
- [Pilot report bodies](report-body.md)
- [Open the local board](open-the-local-board.md)

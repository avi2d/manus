---
kind: how-to
---
# Write a decision brief

Use a brief when the reader needs to understand a finding and decide what to do next.

1. **Context first.** Open the body with a list of short theses, one sentence per item.
   Bold the key word or phrase in each thesis so the reader can scan the list.
   Keep only the facts that change the decision.
2. **Visualization over text.** Show the main point in a Mermaid diagram right after the theses.
   Use a picture to show what leads to what, where options diverge, or what changes.
   Give arrows meaningful labels where the relationship is not obvious.
   Use a vertical flow when a wide diagram would need sideways scrolling on a phone.
   Give the diagram a title and a text description that makes the same point.
3. **Keep detail short.** Put checks, evidence, and limits after the opening.
   Link to the source rather than repeating it.
4. **Check the result.** Run `manus validate <file>` and open the brief on the board.
   Check that the main diagram appears as a picture before the detail and that its labels are readable.

## Related topics

- [Example: Retry an interrupted CSV export](../examples/briefs/export-retry.html)
- [Pilot report bodies](report-body.md)
- [Open the local board](open-the-local-board.md)

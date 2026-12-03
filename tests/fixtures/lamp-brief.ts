export const lampOutline = {
  "Goal and expected result": "Choose a light for the window desk.",
  "Current situation and facts": "The timer switches off the desk lamp.",
  "Already done": "The timer behavior was checked.",
  "Constraints and inputs": "The check covers one desk.",
  "Clear ask": "Review the lamp recommendation.",
};

const lampThesis = "The timer turns off the lamp.";
export const lampContextHtml = "<ul><li>The <strong>timer</strong> turns off the lamp.</li></ul>";
export const lampContext = { tag: "ul", children: [{ tag: "li", children: [
  { text: "The " }, { tag: "strong", children: [{ text: "timer" }] }, { text: " turns off the lamp." },
] }] };

export const lampDiagramPart = {
  tag: "diagram",
  notation: "mermaid",
  source: "flowchart LR; Timer -->|turns off| Lamp",
  title: "Timer flow",
  description: lampThesis,
};
export const lampDiagramHtml = '<diagram notation="mermaid" title="Timer flow" description="The timer turns off the lamp.">' +
  "flowchart LR; Timer -->|turns off| Lamp</diagram>";

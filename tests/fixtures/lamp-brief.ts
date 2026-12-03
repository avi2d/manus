const lampThesis = "The timer turns off the lamp.";
export const lampContextHtml = `<ul><li>${lampThesis}</li></ul>`;
export const lampContext = { tag: "ul", children: [{ tag: "li", children: [{ text: lampThesis }] }] };

export const lampDiagram = {
  diagramId: "lamp-timer",
  notation: "mermaid",
  source: "flowchart LR; Timer -->|turns off| Lamp",
  title: "Timer flow",
  description: lampThesis,
};

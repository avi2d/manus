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

const elementStyle = {
  y: 0, height: 25, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
  fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100,
  roundness: null, version: 1, isDeleted: false, groupIds: [], frameId: null,
  boundElements: null, updated: 0, link: null, locked: false,
};

function label(id: string, x: number, width: number, text: string, seed: number) {
  return {
    ...elementStyle, id, x, width, type: "text", text, originalText: text,
    seed, versionNonce: seed, fontSize: 20, fontFamily: 5, textAlign: "left",
    verticalAlign: "top", containerId: null, autoResize: false, lineHeight: 1.25,
  };
}

export function lampSceneSource(timerLabel = "Timer"): string {
  return JSON.stringify({
    type: "excalidraw", version: 2,
    elements: [
      label("timer", 0, 100, timerLabel, 1),
      { ...elementStyle, id: "arrow", type: "arrow", x: 112, y: 13, width: 52, height: 0,
        seed: 2, versionNonce: 2, points: [[0, 0], [52, 0]],
        startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: "arrow" },
      label("lamp", 178, 150, "Lamp turns off", 3),
    ],
  });
}

export const lampDiagram = {
  notation: "excalidraw",
  source: lampSceneSource(),
  title: "Timer flow",
  description: lampThesis,
};
export const lampDiagramPart = { tag: "diagram", ...lampDiagram };
export const lampDiagramHtml = `<diagram notation="excalidraw" title="Timer flow" description="${lampThesis}">${lampDiagram.source}</diagram>`;

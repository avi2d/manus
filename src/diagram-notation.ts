import { Result, Schema } from "effect";
import { decodeExcalidraw } from "./excalidraw-scene.ts";

const maxMermaidSource = 4000;
export const diagramNotationFix = 'Supply an Excalidraw scene with notation="excalidraw".';
export const AuthoringDiagramNotation = Schema.Literal("excalidraw").annotate({ message: diagramNotationFix });
export const DiagramNotation = Schema.Literals(["mermaid", AuthoringDiagramNotation.literal]);
export type DiagramNotation = typeof DiagramNotation.Type;
export const isAuthoringDiagramNotation = Schema.is(AuthoringDiagramNotation);

export function diagramSourceIssue(notation: DiagramNotation, source: string): string | undefined {
  if (isAuthoringDiagramNotation(notation)) {
    const scene = decodeExcalidraw(source);
    return Result.isFailure(scene) ? scene.failure : undefined;
  }
  if (!/\S/u.test(source)) return "Add diagram source text to the diagram.";
  if (source.length >= maxMermaidSource) return `Keep diagram source under ${maxMermaidSource} characters.`;
}

import { DIAGRAM_DRAG_MIME } from "../canvas/diagram-drag.mjs";
import { getSvgIntrinsicSize } from "./mermaidMarkdown.mjs";

// Contract between rendered Markdown diagrams (drag source) and the canvas drop
// handler (consumer). The MIME type and JSON shape stay stable and are owned by
// the canvas payload parser so both sides cannot drift apart.
export { DIAGRAM_DRAG_MIME };

export function buildDiagramDragPayload({ svg, source, width, height } = {}) {
  if (typeof svg !== "string") return null;
  const snapshot = svg.trim();
  if (!snapshot || !/^<svg\b[\s\S]*<\/svg\s*>$/i.test(snapshot)) return null;
  if (source !== "svg" && source !== "mermaid") return null;

  const intrinsic = getSvgIntrinsicSize(snapshot);
  const resolvedWidth = Number.isFinite(width) && width > 0 ? width : intrinsic?.width;
  const resolvedHeight = Number.isFinite(height) && height > 0 ? height : intrinsic?.height;
  const payload = { svg: snapshot, source };
  if (resolvedWidth && resolvedHeight) {
    payload.width = resolvedWidth;
    payload.height = resolvedHeight;
  }
  return payload;
}

export function writeDiagramDragPayload(dataTransfer, payload) {
  if (!dataTransfer || !payload) return false;
  try {
    dataTransfer.setData(DIAGRAM_DRAG_MIME, JSON.stringify(payload));
  } catch {
    return false;
  }
  try {
    dataTransfer.effectAllowed = "copy";
  } catch {
    // Some synthetic DataTransfer implementations expose a read-only effectAllowed.
  }
  return true;
}

// Shared dragstart seam for rendered Markdown diagrams. Stops the gesture from
// reaching card/canvas drag handlers and publishes the complete sanitized SVG
// snapshot together with its intrinsic size for canvas drop consumers.
export function startDiagramDrag(event, input) {
  if (!event) return null;
  event.stopPropagation?.();
  const payload = buildDiagramDragPayload(input);
  if (!payload || !writeDiagramDragPayload(event.dataTransfer, payload)) {
    event.preventDefault?.();
    return null;
  }
  return payload;
}

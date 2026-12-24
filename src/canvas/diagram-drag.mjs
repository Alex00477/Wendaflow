import {
  DIAGRAM_DEFAULT_HEIGHT,
  DIAGRAM_DEFAULT_WIDTH,
  DIAGRAM_MAX_HEIGHT,
  DIAGRAM_MAX_WIDTH,
  DIAGRAM_MIN_HEIGHT,
  DIAGRAM_MIN_WIDTH,
} from './diagram.mjs';

export const DIAGRAM_DRAG_MIME = 'application/x-wendaflow-svg';

export function isDiagramDrag(dataTransfer) {
  return Array.from(dataTransfer?.types || []).includes(DIAGRAM_DRAG_MIME);
}

export function diagramDropPosition({ clientX, clientY, rect, viewport, width, height }) {
  if (!rect || !viewport || ![clientX, clientY, rect.left, rect.top, viewport.x, viewport.y, viewport.zoom, width, height].every(Number.isFinite) || viewport.zoom <= 0) return null;
  return {
    x: Math.round((clientX - rect.left - viewport.x) / viewport.zoom - width / 2),
    y: Math.round((clientY - rect.top - viewport.y) / viewport.zoom - height / 2),
  };
}

function positiveDimension(value) {
  const parsed = Number.parseFloat(String(value ?? ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function diagramIntrinsicSize(svg) {
  if (typeof svg !== 'string') return null;
  const root = svg.match(/<svg\b([^>]*)>/i)?.[1];
  if (!root) return null;

  const viewBox = root.match(/\bviewBox\s*=\s*(['"])(.*?)\1/i)?.[2]
    ?.trim().split(/[\s,]+/).map(Number);
  if (viewBox?.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0) {
    return { width: viewBox[2], height: viewBox[3] };
  }

  const width = positiveDimension(root.match(/\bwidth\s*=\s*(['"])(.*?)\1/i)?.[2]);
  const height = positiveDimension(root.match(/\bheight\s*=\s*(['"])(.*?)\1/i)?.[2]);
  return width && height ? { width, height } : null;
}

export function parseDiagramDragPayload(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let payload;
  try {
    payload = JSON.parse(value);
  } catch {
    return null;
  }
  const svg = typeof payload?.svg === 'string' ? payload.svg.trim() : '';
  if (!/^<svg\b[\s\S]*<\/svg\s*>$/i.test(svg)) return null;
  const source = payload.source === 'mermaid' ? 'mermaid' : payload.source === 'svg' ? 'svg' : null;
  if (!source) return null;

  const intrinsic = diagramIntrinsicSize(svg);
  const sourceWidth = positiveDimension(payload.width) || intrinsic?.width || DIAGRAM_DEFAULT_WIDTH;
  const sourceHeight = positiveDimension(payload.height) || intrinsic?.height || DIAGRAM_DEFAULT_HEIGHT;
  const scale = Math.min(1, DIAGRAM_MAX_WIDTH / sourceWidth, DIAGRAM_MAX_HEIGHT / sourceHeight);
  const width = Math.max(DIAGRAM_MIN_WIDTH, Math.round(sourceWidth * scale));
  const height = Math.max(DIAGRAM_MIN_HEIGHT, Math.round(sourceHeight * scale));
  const aspectRatio = sourceWidth / sourceHeight;
  if (width / height !== aspectRatio && (width === DIAGRAM_MIN_WIDTH || height === DIAGRAM_MIN_HEIGHT)) {
    const minimumScale = Math.max(DIAGRAM_MIN_WIDTH / sourceWidth, DIAGRAM_MIN_HEIGHT / sourceHeight);
    const minimumWidth = sourceWidth * minimumScale;
    const minimumHeight = sourceHeight * minimumScale;
    if (minimumWidth <= DIAGRAM_MAX_WIDTH && minimumHeight <= DIAGRAM_MAX_HEIGHT) {
      return { svg, source, width: Math.round(minimumWidth), height: Math.round(minimumHeight) };
    }
  }
  return { svg, source, width, height };
}

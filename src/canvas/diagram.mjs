export const DIAGRAM_MIN_WIDTH = 180;
export const DIAGRAM_MIN_HEIGHT = 120;
export const DIAGRAM_MAX_WIDTH = 4800;
export const DIAGRAM_MAX_HEIGHT = 3600;
export const DIAGRAM_DEFAULT_WIDTH = 640;
export const DIAGRAM_DEFAULT_HEIGHT = 400;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function isDiagramNode(node) {
  return node?.type === 'diagram' && typeof node.diagramSvg === 'string';
}

export function createDiagramNode({
  id,
  diagramSvg,
  diagramSource = 'svg',
  title = '',
  x = 0,
  y = 0,
  width = DIAGRAM_DEFAULT_WIDTH,
  height = DIAGRAM_DEFAULT_HEIGHT,
}) {
  if (typeof id !== 'string' || !id) throw new Error('Diagram id is required');
  if (typeof diagramSvg !== 'string' || !diagramSvg.trim()) throw new Error('Diagram SVG is required');
  if (!['svg', 'mermaid'].includes(diagramSource)) throw new Error('Invalid diagram source');
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Invalid diagram position');

  return {
    id,
    type: 'diagram',
    title: String(title || ''),
    content: '',
    parentId: null,
    x,
    y,
    manualWidth: clamp(Number.isFinite(width) ? width : DIAGRAM_DEFAULT_WIDTH, DIAGRAM_MIN_WIDTH, DIAGRAM_MAX_WIDTH),
    manualHeight: clamp(Number.isFinite(height) ? height : DIAGRAM_DEFAULT_HEIGHT, DIAGRAM_MIN_HEIGHT, DIAGRAM_MAX_HEIGHT),
    diagramSvg,
    diagramSource,
    attachments: [],
    relations: [],
    links: [],
  };
}

export function resizeDiagramNode(node, { x = node.x, y = node.y, width, height }) {
  if (!isDiagramNode(node)) throw new Error('Expected a diagram node');
  if (![x, y, width, height].every(Number.isFinite)) throw new Error('Invalid diagram bounds');
  return {
    ...node,
    x,
    y,
    manualWidth: clamp(width, DIAGRAM_MIN_WIDTH, DIAGRAM_MAX_WIDTH),
    manualHeight: clamp(height, DIAGRAM_MIN_HEIGHT, DIAGRAM_MAX_HEIGHT),
  };
}

export function proportionalDiagramSize({ width, height }, deltaX, deltaY) {
  if (![width, height, deltaX, deltaY].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error('Invalid diagram resize input');
  }
  const relativeX = deltaX / width;
  const relativeY = deltaY / height;
  const scaleDelta = Math.abs(relativeX) >= Math.abs(relativeY) ? relativeX : relativeY;
  const minScale = Math.max(DIAGRAM_MIN_WIDTH / width, DIAGRAM_MIN_HEIGHT / height);
  const maxScale = Math.min(DIAGRAM_MAX_WIDTH / width, DIAGRAM_MAX_HEIGHT / height);
  const scale = clamp(1 + scaleDelta, minScale, maxScale);
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
}

export function diagramPositionForArrow(node, key, step = 10) {
  if (!isDiagramNode(node)) throw new Error('Expected a diagram node');
  if (!Number.isFinite(step) || step <= 0) throw new Error('Invalid diagram move step');
  const direction = {
    ArrowLeft: { x: -1, y: 0 },
    ArrowRight: { x: 1, y: 0 },
    ArrowUp: { x: 0, y: -1 },
    ArrowDown: { x: 0, y: 1 },
  }[key];
  return direction ? { x: node.x + direction.x * step, y: node.y + direction.y * step } : null;
}

export function deleteDiagramNodes(nodes, ids) {
  const wanted = ids instanceof Set ? ids : new Set(Array.isArray(ids) ? ids : [ids]);
  return nodes.filter((node) => !isDiagramNode(node) || !wanted.has(node.id));
}

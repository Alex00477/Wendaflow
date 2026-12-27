import { createGraphIndex } from '../../src/canvas/graph-index.mjs';
import { connectionPath } from '../../src/canvas/camera.mjs';
import { ZOOM_MIN, ZOOM_MAX } from '../../src/canvas/pinch.mjs';

export const PALETTE = ['#18181B', '#EA761B', '#E1AD16', '#3174DF', '#7844C2', '#A581E3', '#D0B9F7'];
export const edgeColor = depth => PALETTE[Math.min(depth, PALETTE.length - 1)];
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const fitZoom = value => clamp(value, ZOOM_MIN, ZOOM_MAX);
export const rect = n => ({ width: n.width, height: n.height || n.measured || 204 });
export const edgeType = value => value === 'trunk' || value === 'continue' ? 'continue' : 'branch';
const GAP = 52, COLUMN = 132;
const bottom = n => n.y + rect(n).height;
const middle = n => n.y + rect(n).height / 2;
const horizontal = (a, b, gap) => a.x < b.x + b.width + gap && a.x + a.width + gap > b.x;
export const overlaps = (a, b, gap = 0) => horizontal(a, b, gap) && a.y < bottom(b) + gap && bottom(a) + gap > b.y;

// The shared index understands any number of trunk edges. The web document
// normalizer enforces a single trunk, so only adapt the spelling at this seam.
export function tree(nodes) {
  const index = createGraphIndex(nodes.map(n => n.edgeKind === 'continue' ? { ...n, edgeKind: 'trunk' } : n));
  const levels = new Map();
  for (const id of index._order) {
    const n = index.byId.get(id);
    if (n.parentId && !levels.has(n.parentId)) throw Error('画布关系存在环路或缺少父节点。');
    levels.set(id, n.parentId ? levels.get(n.parentId) + Number(n.edgeKind === 'branch') : 0);
  }
  const folded = new Set(nodes.filter(n => n.folded).map(n => n.id));
  const visible = new Set(index.visibleNodes(folded).map(n => n.id));
  const byId = new Map(nodes.map(n => [n.id, n]));
  return { ...index, byId, levels, visible };
}

export function removeNodes(nodes, ids) {
  const remaining = nodes.filter(n => !ids.has(n.id)).map(n => {
    if (!ids.has(n.parentId)) return n;
    const { parentId, edgeKind, ...root } = n;
    return root;
  });
  const branches = new Set(remaining.filter(n => n.edgeKind === 'branch').map(n => n.parentId));
  return remaining.map(n => n.folded && !branches.has(n.id) ? { ...n, folded: false } : n);
}

// Sweeping the occupied vertical intervals avoids arbitrary retry limits and
// includes hidden cards, so expanding cannot reveal a newly created overlap.
function available(node, occupied, y, sign) {
  const height = rect(node).height;
  const spans = occupied.filter(n => n.type !== 'group' && horizontal(node, n, GAP));
  spans.sort((a, b) => sign > 0 ? a.y - b.y : bottom(b) - bottom(a));
  for (const other of spans) {
    if (y >= bottom(other) + GAP || y + height <= other.y - GAP) continue;
    y = sign > 0 ? bottom(other) + GAP : other.y - height - GAP;
  }
  return y;
}

function nearest(node, occupied, y, preferred = 1) {
  const a = available(node, occupied, y, preferred);
  const b = available(node, occupied, y, -preferred);
  return Math.abs(a - y) <= Math.abs(b - y) ? a : b;
}

export function placeNode(nodes, node) {
  const parent = nodes.find(n => n.id === node.parentId);
  if (!parent) return { ...node, y: nearest(node, nodes, node.y) };
  const siblings = nodes.filter(n => n.parentId === parent.id && n.edgeKind === node.edgeKind);
  const start = { ...node, x: parent.x + parent.width + COLUMN };
  const y = middle(parent) - rect(node).height / 2;
  if (node.edgeKind === 'continue') {
    // Keep the first path horizontal even if a hand-placed card blocks it.
    if (!siblings.length) {
      for (const other of nodes.filter(n => n.type !== 'group').sort((a, b) => a.x - b.x)) {
        if (overlaps({ ...start, y }, other, GAP)) start.x = other.x + other.width + COLUMN;
      }
      return { ...start, y };
    }
    return { ...start, y: nearest(start, nodes, y, siblings.length % 2 ? 1 : -1) };
  }
  const above = available(start, nodes, parent.y - GAP - rect(start).height, -1);
  const below = available(start, nodes, bottom(parent) + GAP, 1);
  const useAbove = Math.abs(above - y) === Math.abs(below - y) ? siblings.length % 2 === 0 : y - above < below - y;
  return { ...start, y: useAbove ? above : below };
}

// Reserve complete subtree bands from the leaves upwards, including folded
// children. An iterative walk keeps deep imported conversations off the stack.
export function tidy(nodes) {
  const { byId, children, _order } = tree(nodes);
  const bands = new Map(), offsets = new Map(), placed = new Map();
  for (let i = _order.length - 1; i >= 0; i--) {
    const id = _order[i], n = byId.get(id), half = rect(n).height / 2;
    let up = half, down = half;
    const kids = children.get(id).map(key => byId.get(key));
    const straight = kids.filter(k => k.edgeKind === 'continue');
    const branches = kids.filter(k => k.edgeKind === 'branch');
    for (const child of [...straight, ...branches]) {
      const band = bands.get(child.id);
      const center = child === straight[0];
      const above = child.edgeKind === 'branch' ? up <= down : up < down;
      const dy = center ? 0 : above ? -(up + GAP + band.down) : down + GAP + band.up;
      offsets.set(child.id, dy);
      up = Math.max(up, band.up - dy);
      down = Math.max(down, band.down + dy);
    }
    bands.set(id, { up, down });
  }
  const roots = nodes.filter(n => !n.parentId && n.type !== 'group').sort((a, b) => a.y - b.y);
  let cursor = 0;
  for (const n of roots) {
    const band = bands.get(n.id);
    placed.set(n.id, { ...n, x: 0, y: cursor + band.up - rect(n).height / 2 });
    cursor += band.up + band.down + GAP * 2;
  }
  for (const id of _order) {
    const node = byId.get(id), parent = placed.get(node.parentId);
    if (parent) placed.set(id, { ...node, x: parent.x + parent.width + COLUMN,
      y: middle(parent) + offsets.get(id) - rect(node).height / 2 });
  }
  return nodes.map(n => placed.has(n.id) ? { ...placed.get(n.id), pinned: false } : n);
}

export function measuredLayout(nodes, measurements) {
  let changed = false;
  const next = nodes.map(n => {
    const measured = measurements.get(n.id);
    if (n.height || !measured || Math.abs((n.measured || 0) - measured) < 1) return n;
    changed = true;
    return { ...n, measured, y: n.pinned || !n.parentId ? n.y : middle(n) - measured / 2 };
  });
  if (!changed) return nodes;
  const occupied = [], placed = new Map();
  // Manual locations outrank older, then newly inserted, automatic locations.
  for (const n of [...next].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))) {
    if (n.type === 'group') continue;
    const y = occupied.some(o => overlaps(n, o, 12)) ? nearest(n, occupied, n.y) : n.y;
    const actual = y === n.y ? n : { ...n, y };
    placed.set(n.id, actual);
    occupied.push(actual);
  }
  return next.map(n => placed.get(n.id) || n);
}

export function edgePath(a, b) {
  const sa = rect(a), sb = rect(b);
  const dx = b.x + sb.width / 2 - a.x - sa.width / 2, dy = middle(b) - middle(a);
  const forward = dx >= 0;
  const x1 = a.x + (forward ? sa.width : 0), x2 = b.x + (forward ? 0 : sb.width);
  const y1 = middle(a), y2 = middle(b);
  if (b.edgeKind === 'branch') {
    if (Math.abs(dy) < 24 && Math.abs(dx) > (sa.width + sb.width) / 2) {
      // A manually moved branch still needs an unmistakable bend.
      const lift = Math.min(120, Math.max(44, Math.abs(x2 - x1) / 3));
      return `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${Math.min(y1, y2) - lift} ${x2} ${y2}`;
    }
    return connectionPath('parent', a, b, sa, sb);
  }
  if (Math.abs(dx) >= (sa.width + sb.width) / 2) return `M ${x1} ${y1} L ${x2} ${y2}`;
  return `M ${a.x + sa.width / 2} ${dy >= 0 ? bottom(a) : a.y} L ${b.x + sb.width / 2} ${dy >= 0 ? b.y : bottom(b)}`;
}

export function zoomAt(camera, point, zoom) {
  const z = fitZoom(zoom), k = z / camera.zoom;
  return { x: point.x - (point.x - camera.x) * k, y: point.y - (point.y - camera.y) * k, zoom: z };
}

export function frame(nodes, size, zoom) {
  if (!nodes.length) return { x: 32, y: 32, zoom: 1 };
  let left = Infinity, top = Infinity, right = -Infinity, end = -Infinity;
  for (const n of nodes) {
    left = Math.min(left, n.x); top = Math.min(top, n.y);
    right = Math.max(right, n.x + n.width); end = Math.max(end, bottom(n));
  }
  const z = fitZoom(zoom ?? Math.min(1, (size.width - 104) / (right - left), (size.height - 128) / (end - top)));
  return { x: (size.width - z * (right + left)) / 2, y: (size.height - z * (top + end)) / 2, zoom: z };
}

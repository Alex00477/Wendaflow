import { clamp, edgeType, fitZoom, tree } from './graph.mjs';

export const uid = () => crypto.randomUUID();
export const isId = id => typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
export const dirname = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const inDir = (path, name) => [path, name].filter(Boolean).join('/');
export const DEFAULT_DIR = 'Wendaflow';
const reserved = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:\.|$)/i;

export function safeName(value, fallback = '未命名', limit = 56) {
  const clean = String(value ?? '').normalize('NFC').replace(/[\u0000-\u001f<>:"/\\|?*#^\[\]]/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  const name = Array.from(clean).slice(0, limit).join('').replace(/[ .]+$/, '') || fallback;
  return reserved.test(name) ? '_' + name : name;
}

export function vaultPath(value) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\\') || value.length > 1024 ||
    value.split('/').some(bit => !bit || bit.startsWith('.') || /[ .]$/.test(bit) || reserved.test(bit) || /[\u0000-\u001F<>:"|?*]/.test(bit))) {
    throw Error('请使用库内的相对路径，不含隐藏目录、保留名称和上级路径。');
  }
  return value;
}

export function newCanvas(name, id = uid()) {
  return { format: 'wendaflow-obsidian', version: 1, id, name: safeName(name, '未命名画布'), revision: 0,
    viewport: { x: 48, y: 48, zoom: 1 }, nodes: [] };
}

const finite = value => Number.isFinite(value) && Math.abs(value) <= 1e9;
function checkedNode(n) {
  if (!isId(n?.id) || !['conversation', 'thought', 'diagram', 'group'].includes(n.type) ||
    !finite(n.x) || !finite(n.y) || !finite(n.width)) throw Error('节点类型、标识或位置无效。');
  const node = { id: n.id, type: n.type, x: n.x, y: n.y, width: clamp(n.width, 216, 4800) };
  if (n.type === 'group') node.label = String(n.label || '分组').slice(0, 200);
  else {
    if (!isId(n.noteId) || typeof n.path !== 'string' || !/\.md$/i.test(n.path)) throw Error('画布缺少笔记关联。');
    node.noteId = n.noteId;
    node.path = vaultPath(n.path);
  }
  if (validRoute(n.route)) node.route = n.route;
  if (typeof n.summary === 'string' && n.summary) node.summary = safeName(n.summary);
  if (n.untitled === true) node.untitled = true;
  if (n.parentId) {
    if (!isId(n.parentId) || !['branch', 'trunk', 'continue'].includes(n.edgeKind)) throw Error('连线无效。');
    node.parentId = n.parentId;
    node.edgeKind = edgeType(n.edgeKind);
  }
  for (const key of ['height', 'measured']) if (finite(n[key]) && n[key] > 0) node[key] = clamp(n[key], 100, 3600);
  for (const key of ['folded', 'pinned']) if (n[key] === true) node[key] = true;
  return node;
}

const validRoute = value => typeof value === 'string' && /^(?:0|[1-9][0-9]{0,8}(?:-[1-9][0-9]{0,8})*)$/.test(value);
export function nextRoute(counters, parent, kind) {
  const path = parent?.route || '0';
  if (!parent || kind !== 'branch') return path;
  const index = (counters[path] || 0) + 1;
  if (index > 999999999) throw Error('该层分支编号已用尽。');
  counters[path] = index;
  return path === '0' ? String(index) : path + '-' + index;
}

// A high-water mark survives deletion and undo. Legacy nodes are numbered
// in file order, resolving ancestors first even for reordered imports.
export function routes(nodes, graph, previous) {
  const counters = {};
  for (const [route, value] of Object.entries(previous || {})) {
    if (validRoute(route) && Number.isSafeInteger(value) && value > 0) counters[route] = value;
  }
  for (const n of nodes) if (n.route && n.route !== '0') {
    const parts = n.route.split('-');
    const index = Number(parts.pop()), key = parts.join('-') || '0';
    counters[key] = Math.max(counters[key] || 0, index);
  }
  for (const node of nodes) {
    if (node.type === 'group' || node.route) continue;
    const missing = [];
    for (let n = node; n && !n.route; n = graph.byId.get(n.parentId)) missing.push(n);
    for (const n of missing.reverse()) n.route = nextRoute(counters, graph.byId.get(n.parentId), n.edgeKind);
  }
  return counters;
}

// Whitelist the on-disk contract. Never serialize a React object, model request,
// work directory, CLI checkpoint, editor text or credentials into a canvas.
export function documentOf(doc) {
  if (doc?.format !== 'wendaflow-obsidian' || doc.version !== 1 || !isId(doc.id) || !Array.isArray(doc.nodes) ||
    !Number.isSafeInteger(doc.revision) || doc.revision < 0) throw Error('画布版本或标识无效，已保留原文件。');
  const viewport = doc.viewport;
  if (!viewport || ![viewport.x, viewport.y, viewport.zoom].every(finite) || viewport.zoom <= 0) throw Error('视口无效。');
  const nodes = doc.nodes.map(checkedNode);
  if (new Set(nodes.map(n => n.id)).size !== nodes.length) throw Error('同一画布中发现重复节点标识。');
  const graph = tree(nodes);
  if (nodes.some(n => n.parentId && (n.type === 'group' || graph.byId.get(n.parentId)?.type === 'group'))) throw Error('分组不能作为对话父节点。');
  return { ...newCanvas(doc.name, doc.id), revision: doc.revision, nodes, counters: routes(nodes, graph, doc.counters),
    viewport: { x: viewport.x, y: viewport.y, zoom: fitZoom(viewport.zoom) } };
}
export const encode = doc => JSON.stringify(documentOf(doc), null, 2) + '\n';
export const decode = raw => documentOf(JSON.parse(raw.replace(/^\ufeff/, '')));

export function frozenPoint(card) {
  const point = card?.head ?? card?.base;
  if (!point) return null;
  if (![point.threadId, point.turnId].every(v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v))) {
    throw Error('原生会话定位无效，请重新定位或新建独立根卡。');
  }
  return { threadId: point.threadId, turnId: point.turnId };
}

import { crc32 } from '../../src/canvas/zip.mjs';
import { displayTitle, shortText, cardName } from './summary.mjs';
import { decode, encode, routes, frozenPoint, inDir, newCanvas, safeName, uid, vaultPath } from './document.mjs';
import { makeNote, noteInfo, setProperty, stateFromWeb } from './markdown.mjs';
import { clamp, edgeType, tree } from './graph.mjs';
import { cardKey, digest } from './local.mjs';
import { ensureFolder, freePath } from './notes.mjs';

const MAX = 128 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const text = s => typeof s === 'string' ? s : '';
const number = (v, fallback) => Number.isFinite(v) ? v : fallback;
const safeRef = value => /^[a-z0-9_.:-]{1,160}$/i.test(value) ? value : 'id-' + digest(String(value)).slice(0, 12);

// The web exporter produces STORED UTF-8 entries. Never extract archive paths
// or decompress attacker-supplied streams into unbounded buffers.
export function readPackage(bytes, name) {
  if (bytes.length > MAX + 1024 * 1024) throw Error('导出包过大，请在网页分批导出。');
  const entries = [];
  function add(buffer, label) {
    let payload;
    try { payload = JSON.parse(utf8.decode(buffer)); } catch { throw Error('无法解析 UTF-8 画布副本。'); }
    if (!Array.isArray(payload?.nodes) || payload.nodes.length > 50000 ||
        (payload.version != null && payload.version !== 1) ||
        (payload.format && !['branchspace-wdf', 'wonderful-wdf', 'wendaflow-obsidian'].includes(payload.format))) {
      throw Error('无法识别的画布格式或版本。');
    }
    entries.push({ payload, label: safeName(label.replace(/\.(wdf|wflow|json)$/i, '')) });
  }
  if (!/\.zip$/i.test(name)) add(bytes, name);
  else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u32 = i => view.getUint32(i, true), u16 = i => view.getUint16(i, true);
    let at = 0;
    while (at + 30 <= bytes.length && u32(at) === 0x04034b50) {
      if (entries.length >= 512 || u16(at + 8) !== 0 || (u16(at + 6) & 9) || u32(at + 18) !== u32(at + 22)) {
        throw Error('仅支持网页导出的无压缩 WDF 包。');
      }
      const start = at + 30 + u16(at + 26) + u16(at + 28), end = start + u32(at + 18);
      const filename = utf8.decode(bytes.subarray(at + 30, at + 30 + u16(at + 26)));
      if (end > bytes.length || !/^[^/\\]+\.wdf$/i.test(filename)) throw Error('压缩包目录或大小无效。');
      const data = bytes.subarray(start, end);
      if (crc32(data) !== u32(at + 14)) throw Error('导出包校验失败。');
      add(data, filename); at = end;
    }
    if (!entries.length || at + 22 > bytes.length || u32(at) !== 0x02014b50 || u32(bytes.length - 22) !== 0x06054b50 ||
      u16(bytes.length - 12) !== entries.length) throw Error('导出包不完整，请重新导出。');
  }
  return entries;
}

function attachment(item, index) {
  const title = safeName(item?.name, '附件');
  let bytes, ext;
  if (typeof item?.text === 'string') {
    ext = 'txt'; bytes = new TextEncoder().encode(item.text);
  } else {
    const match = /^data:(image\/(?:png|jpeg|webp|gif)|application\/pdf|text\/plain);base64,([A-Za-z\d+/]+=*)$/i.exec(text(item?.dataUrl));
    if (!match) return null;
    ext = ({ 'application/pdf': 'pdf', 'text/plain': 'txt' })[match[1]] || match[1].split('/')[1].toLowerCase();
    bytes = Uint8Array.from(Buffer.from(match[2], 'base64'));
  }
  if (bytes.length > 32 * 1024 * 1024) throw Error('单个附件超过 32 MB，请拆分源文件。');
  const filename = index + '-' + title.replace(/\.[a-z\d]{1,8}$/i, '') + '.' + ext;
  return { filename, bytes, hash: digest(bytes), embed: ext !== 'txt' };
}

export function fence(language, source) {
  const marks = '~'.repeat(Math.max(3, ...(source.match(/~+/g) || []).slice(0, 10000).map(s => s.length + 1)));
  return marks + language + '\n' + source + '\n' + marks;
}

function history(node) {
  const complete = Array.isArray(node.previousAnswers) ? node.previousAnswers.filter(a => a && (text(a.prompt) || text(a.content))) : [];
  const records = Array.isArray(node.requestHistory) ? node.requestHistory : [];
  const prior = [...complete];
  for (const item of records) {
    if (!text(item?.prompt) || item.prompt === node.prompt || prior.some(a => a.prompt === item.prompt)) continue;
    prior.push({ prompt: item.prompt, content: text(item.answer) || text(item.response) || '（原存档仅保留了提问）' });
  }
  return prior;
}

function modelOf(node, warnings, name) {
  if (node.type !== 'conversation') return null;
  let head = null, base = null;
  const answered = !!(node.content || history(node).length || node.status === 'done');
  try {
    head = frozenPoint({ head: node.codex?.head });
    base = frozenPoint({ base: node.codex?.base });
  } catch { warnings.push(name + ' 的原生定位格式无效，已保留静态内容。'); }
  if (!head && answered) warnings.push(name + ' 缺少已完成的原生轮次，只能阅读和编辑。');
  return { phase: head ? 'saved' : answered ? 'legacy' : 'empty', head, base: answered && !head ? null : base,
    draft: answered ? '' : text(node.prompt), imported: true };
}

// Multiple WDF entries in a single web export can have the same display
// name. Reserve all destinations before presenting a single confirmation.
export async function previewImports(hub, inputs) {
  const plans = new Map(), reserved = new Set();
  for (const input of inputs) {
    const plan = await previewImport(hub, input, reserved);
    const prior = plans.get(plan.manifest.key);
    if (prior) {
      prior.conflicts.push('导出包中有相同的画布副本，将只导入一次。');
      continue;
    }
    reserved.add(plan.manifest.folder);
    plans.set(plan.manifest.key, plan);
  }
  return [...plans.values()];
}

export async function previewImport(hub, { payload, label }, reserved = []) {
  const copy = payload.format === 'wendaflow-obsidian' ? decode(JSON.stringify(payload)) : null;
  const name = safeName(payload.canvas?.name || copy?.name || label, '导入画布');
  const key = digest(JSON.stringify([payload.canvas?.id || copy?.id || name, payload.nodes, payload.collapsedIds || []]));
  const saved = hub.journal.state.imports[key];
  const root = vaultPath(hub.settings.folder);
  const preferred = inDir(root, name + ' · 导入');
  const folder = saved?.folder || freePath(hub.vault, root, name + ' · 导入', '', reserved);
  const board = newCanvas(name, saved?.id || uid());
  const viewport = payload.viewport;
  if (viewport && [viewport.x, viewport.y, viewport.zoom].every(Number.isFinite) && viewport.zoom > 0) {
    board.viewport = { x: viewport.x, y: viewport.y, zoom: viewport.zoom };
  }
  const mapping = new Map(), warnings = [], files = [], cards = [], used = new Set();
  const folded = new Set(Array.isArray(payload.collapsedIds) ? payload.collapsedIds : []);
  const source = copy?.nodes || payload.nodes;
  for (const [i, n] of source.entries()) {
    if (!text(n?.id) || mapping.has(n.id)) throw Error('源画布存在缺失或重复的节点标识。');
    const old = saved?.mapping?.[i];
    mapping.set(n.id, { source: safeRef(n.id), id: old?.id || uid(), noteId: n.type === 'group' ? undefined : old?.noteId || uid() });
  }
  let histories = 0, native = 0, attachments = 0;
  for (const n of source) {
    const ref = mapping.get(n.id);
    const type = ['group', 'diagram', 'conversation'].includes(n.type) ? n.type : 'thought';
    const title = safeName(n.title || n.label || n.prompt || n.content, type === 'diagram' ? '图表' : '导入卡片');
    const target = { id: ref.id, type, x: number(n.x, 0), y: number(n.y, 0),
      width: clamp(number(n.manualWidth ?? n.width, 352), 216, 4800) };
    if (n.manualHeight || n.height) target.height = clamp(number(n.manualHeight ?? n.height, 240), 140, 3600);
    if (n.folded || folded.has(n.id)) target.folded = true;
    board.nodes.push(target);
    if (type === 'group') { target.label = title; continue; }
    if (n.parentId && mapping.get(n.parentId)?.noteId && n.parentId !== n.id) {
      target.parentId = mapping.get(n.parentId).id;
      target.edgeKind = edgeType(n.edgeKind);
      if (!['trunk', 'continue', 'branch'].includes(n.edgeKind)) warnings.push(title + ' 旧边未标注，按分支保留。');
    } else if (n.parentId) warnings.push(title + ' 父节点无法定位，改为独立入口。');
    target.summary = shortText(title);
    if (copy) target.route = n.route;
    target.noteId = ref.noteId;
    ref.path = target.path = inDir(folder, ref.noteId + '.md');
    if (copy) {
      const { entry, issue } = await hub.notes.find(n, true);
      if (!entry || issue) throw Error('画布副本有缺失或冲突的关联笔记，无法安全复制。');
      target.summary = displayTitle(n, entry);
      files.push({ path: target.path, raw: setProperty(entry.raw, 'wf-id', ref.noteId), noteId: ref.noteId });
      if (type === 'conversation') {
        const old = hub.journal.get(copy.id, n.id);
        const record = old && old.noteId === n.noteId ? { base: old.base, head: old.head, phase: old.head ? 'saved' : 'legacy' } : { phase: 'legacy' };
        if (record.head) native++;
        else warnings.push(title + ' 缺少已完成的原生轮次，只能阅读和编辑。');
        cards.push({ key: cardKey(board.id, target.id), value: { ...record, noteId: ref.noteId } });
      }
      continue;
    }
    const sections = [], previous = history(n);
    histories += previous.length;
    for (const [i, item] of previous.entries()) {
      sections.push('## 历史问答 ' + (i + 1), text(item.prompt), text(item.content));
    }
    if (type === 'diagram') {
      if (text(n.diagramSvg)) sections.push(fence('svg', n.diagramSvg));
      else warnings.push(title + ' 缺少原始图元，无法恢复。');
    }
    if (type === 'conversation' && n.prompt) sections.push('## 问题', text(n.prompt));
    if (n.content) {
      if (type === 'conversation') sections.push('## 回答');
      sections.push(text(n.content));
    }
    if (Array.isArray(n.tags)) sections.push(n.tags.filter(t => typeof t === 'string').map(t => '#' + t.replace(/^#/, '')).join(' '));
    if (n.type === 'action') warnings.push(title + ' 为旧工具卡，仅保留静态内容。');
    const extra = [...(Array.isArray(n.extraParentIds) ? n.extraParentIds : []), ...(Array.isArray(n.links) ? n.links : []),
      ...(Array.isArray(n.relations) ? n.relations.map(r => r?.targetId) : [])].filter(t => typeof t === 'string');
    if (extra.length) {
      const message = '原画布的额外父节点或关系仅作静态记录 ' + extra.map(id => safeRef(id) + (mapping.has(id) ? '' : '（缺失）')).join('、');
      warnings.push(title + ' ' + message); sections.push('> ' + message);
    }
    for (const item of [...previous, n]) for (const a of Array.isArray(item.attachments) ? item.attachments : []) {
      const asset = attachment(a, attachments + 1);
      if (!asset) { warnings.push(title + ' 缺失或不支持的附件 ' + safeName(a?.name, '未命名')); continue; }
      attachments++;
      const path = inDir(folder, 'attachments/' + asset.filename);
      files.push({ ...asset, path });
      sections.push((asset.embed ? '!' : '') + '[[' + path + ']]');
    }
    const model = modelOf(n, warnings, title);
    if (model) {
      if (model.head) native++;
      cards.push({ key: cardKey(board.id, target.id), value: { ...model, noteId: ref.noteId } });
    }
    files.push({ path: target.path, noteId: ref.noteId, raw: makeNote(ref.noteId, type, text(n.title) || title,
      sections.filter(Boolean).join('\n\n'), stateFromWeb(n.understanding)) });
  }
  board.counters = routes(board.nodes, tree(board.nodes), copy?.counters);
  const noteFiles = new Map(files.filter(f => f.noteId).map(f => [f.noteId, f]));
  for (const [i, n] of board.nodes.entries()) {
    if (!n.noteId) continue;
    const label = cardName(name, n.route, n.summary);
    let path = saved?.mapping?.[i]?.path || inDir(folder, label + '.md'), suffix = 1;
    while (used.has(path.toLowerCase())) path = inDir(folder, label + ' ' + (++suffix) + '.md');
    used.add(path.toLowerCase());
    mapping.get(source[i].id).path = noteFiles.get(n.noteId).path = n.path = vaultPath(path);
  }
  const filePath = inDir(folder, name + '.wflow');
  const entries = [...mapping.values()];
  const manifest = { version: 1, key, id: board.id, folder, path: filePath, mapping: entries, warnings,
    attachments: files.filter(f => f.bytes).map(f => f.path) };
  const conflicts = [];
  if (!saved && preferred !== folder) conflicts.push('同名目录已存在，将使用独立目录。');
  if (saved) conflicts.push(saved.complete ? '此前已导入，将打开原结果。' : '发现中断的导入，将校验后补全。');
  if (!saved?.complete) for (const file of files) {
    const existing = hub.vault.getFileByPath(file.path);
    if (existing) conflicts.push('同名文件将核对身份，禁止覆盖 ' + file.path);
  }
  return { manifest, board, files, cards, conflicts, histories, native, attachments,
    edges: board.nodes.filter(n => n.parentId).length };
}

export function importConfirmed(hub, preview) {
  return hub.structure.run(async () => {
    const { manifest, board, files, cards } = preview;
    const { key, folder, path } = manifest;
    const vault = hub.vault;
    const saved = hub.journal.state.imports[key];
    if (saved?.complete) {
      const file = vault.getFileByPath(saved.path) || (await hub.list()).find(e => e.doc?.id === saved.id)?.file;
      if (!file || decode(await vault.read(file)).id !== saved.id) throw Error('导入目标已移动或删除，请从回收站恢复原画布。');
      return hub.open(file);
    }
    if (saved && saved.id !== board.id) throw Error('导入计划已变化，请重新预览。');
    if (!saved && vault.getAbstractFileByPath(folder)) throw Error('目标目录已存在，请重新预览。');
    await hub.journal.transact(state => { state.imports[key] = manifest; });
    await ensureFolder(vault, inDir(folder, 'attachments'));
    for (const item of files) {
      const existing = vault.getFileByPath(item.path);
      if (existing) {
        const matches = item.bytes ? digest(new Uint8Array(await vault.readBinary(existing))) === item.hash :
          noteInfo(await vault.read(existing)).id === item.noteId;
        if (!matches) throw Error('发现冲突，未覆盖 ' + item.path + '。请移开冲突文件后重新导入。');
        continue;
      }
      if (item.bytes) await vault.createBinary(item.path, item.bytes.buffer);
      else {
        const found = hub.notes.lookup(item);
        if (found.matches.length) throw Error('已导入笔记发生移动或复制，恢复原位后再试。');
        hub.notes.put(await vault.create(item.path, item.raw), item.raw);
      }
    }
    const report = inDir(folder, '导入清单.json');
    const reportFile = vault.getFileByPath(report);
    if (!reportFile) await vault.create(report, JSON.stringify(manifest, null, 2));
    else if (JSON.parse(await vault.read(reportFile)).key !== key) throw Error('导入清单冲突，未覆盖。');
    await hub.journal.transact(state => { for (const c of cards) state.cards[c.key] ??= c.value; });
    let file = vault.getFileByPath(path);
    if (!file) file = await vault.create(path, encode(board));
    else if (decode(await vault.read(file)).id !== manifest.id) throw Error('目标画布冲突，未覆盖。');
    await hub.journal.transact(state => { state.imports[key].complete = true; });
    hub.changed();
    return hub.open(file);
  });
}

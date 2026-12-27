import { fileStem, tags, wikiLinks } from './markdown.mjs';
import { editors } from './notes.mjs';
import { tree } from './graph.mjs';

function terms(text) {
  const value = text.normalize('NFKC').toLowerCase().slice(0, 1600);
  return new Set((value.match(/[a-z0-9_-]{3,}|[\p{Script=Han}]{2,}/gu) || []).flatMap(word => {
    if (!/\p{Script=Han}/u.test(word) || word.length < 3) return [word];
    return Array.from({ length: Math.min(60, word.length - 1) }, (_, i) => word.slice(i, i + 2));
  }));
}
const intersection = (a, b) => [...a].filter(t => b.has(t)).slice(0, 3);
function links(app, file, raw) {
  const found = new Set(Object.keys(app.metadataCache.resolvedLinks?.[file.path] || {}));
  for (const link of wikiLinks(raw)) {
    const target = app.metadataCache.getFirstLinkpathDest(link, file.path);
    if (target) found.add(target.path);
  }
  return found;
}
function allTags(app, file, raw) {
  const result = tags(raw);
  const fm = app.metadataCache.getFileCache(file)?.frontmatter?.tags;
  for (const t of Array.isArray(fm) ? fm : typeof fm === 'string' ? fm.split(/[ ,]+/) : []) {
    if (typeof t === 'string' && t.trim()) result.add(t.replace(/^#/, '').toLowerCase());
  }
  return result;
}

// Read-only query. Listing a board never opens a view or schedules a path save.
export async function related(hub, file) {
  const app = hub.app, disk = await hub.vault.read(file);
  hub.notes.observeDisk(file, disk);
  const raw = editors(app, file)[0]?.editor.getValue() ?? disk;
  const source = hub.notes.entries.get(file.path);
  const title = source?.title || file.basename;
  const names = terms(title), words = terms(title + ' ' + (source?.body ?? raw));
  const linked = links(app, file, raw), labels = allTags(app, file, raw);
  const rows = new Map();
  for (const { doc, file: canvas } of await hub.list()) {
    if (!doc) continue;
    const current = doc.nodes.filter(n => n.noteId && n.noteId === source?.id);
    const graph = tree(doc.nodes);
    for (const n of doc.nodes) {
      if (!n.noteId || n.noteId === source?.id) continue;
      const { entry, issue } = hub.notes.lookup(n);
      if (issue || !entry || entry.file === file) continue;
      const reasons = []; let score = 0;
      for (const here of current) {
        if (here.parentId === n.id || n.parentId === here.id) { reasons.push('同画布父子'); score += 1000; }
        else if (here.parentId && n.parentId === here.parentId) { reasons.push('同级节点'); score += 900; }
        else if ((graph.isDescendant(n.id, here.id) || graph.isDescendant(here.id, n.id)) &&
          Math.abs(graph.depth.get(here.id) - graph.depth.get(n.id)) <= 3) { reasons.push('邻近路径'); score += 800; }
      }
      const isLinked = linked.has(entry.path);
      if (isLinked || links(app, entry.file, entry.raw).has(file.path)) { reasons.push(isLinked ? '已有链接' : '反向链接'); score += 100; }
      const shared = intersection(labels, allTags(app, entry.file, entry.raw));
      if (shared.length) { reasons.push('共同标签 ' + shared.map(t => '#' + t).join(' ')); score += 50; }
      const titleHits = intersection(names, terms(entry.title));
      if (titleHits.length) { reasons.push('标题包含 ' + titleHits.join('、')); score += 35; }
      else {
        const hits = intersection(words, terms(entry.title || fileStem(entry.path))).filter(t => !['问题', '回答', '理解', '空白'].includes(t));
        if (hits.length) { reasons.push('关键词 ' + hits.join('、')); score += 12; }
      }
      if (score && (!rows.has(n.id) || rows.get(n.id).score < score)) rows.set(n.id, {
        node: n, title: entry.title, canvas, name: doc.name, score, reasons, linked: isLinked, file: entry.file,
      });
    }
  }
  return [...rows.values()].sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
}

export async function insertLink(hub, source, row) {
  const target = await hub.notes.require(row.node);
  if (source === target.file || target.file !== row.file) throw Error('目标文件已变化，请重新查找。');
  const targetName = hub.app.metadataCache.fileToLinktext(target.file, source.path, true);
  const link = '[[' + targetName + ']]';
  let inserted = false;
  await hub.notes.writer.run(() => hub.notes.edit(source, raw => {
    if (links(hub.app, source, raw).has(target.path) || wikiLinks(raw).includes(targetName)) return raw;
    inserted = true;
    const nl = raw.includes('\r\n') ? '\r\n' : '\n';
    return raw + (raw.endsWith(nl) ? nl : nl + nl) + link + nl;
  }));
  return inserted;
}

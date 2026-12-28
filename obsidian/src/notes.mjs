import { noteInfo, setProperty, textEdit } from './markdown.mjs';
import { dirname, inDir, safeName, uid, vaultPath } from './document.mjs';
import { digest, Observable, Serial } from './local.mjs';

export async function ensureFolder(vault, path) {
  if (!path) return;
  let at = '';
  for (const part of vaultPath(path).split('/')) {
    at = inDir(at, part);
    if (!vault.getAbstractFileByPath(at)) {
      try { await vault.createFolder(at); }
      catch (error) { if (!vault.getAbstractFileByPath(at)) throw error; }
    }
    if (!vault.getFolderByPath(at)) throw Error('同名文件占用了目录，请更换位置。');
  }
}

export function freePath(vault, folder, title, extension = '', reserved = []) {
  const name = safeName(title, '未命名', extension === '.md' ? 242 : 56);
  const paths = new Set(vault.getAllLoadedFiles().map(f => f.path.toLowerCase()));
  for (const p of reserved) paths.add(p.toLowerCase());
  for (let i = 1; i < 100000; i++) {
    const test = inDir(folder, name + (i > 1 ? ' ' + i : '') + extension);
    if (!paths.has(test.toLowerCase())) return vaultPath(test);
  }
  throw Error('同名文件过多，请换一个名称。');
}

export function editors(app, file) {
  return app.workspace.getLeavesOfType('markdown').map(l => l.view)
    .filter(v => v.file === file && v.editor && v.getMode() === 'source');
}
const normalized = raw => raw.replace(/\r\n/g, '\n');

async function editFile(app, file, transform, baseline) {
  const vault = app.vault;
  if (!file || vault.getFileByPath(file.path) !== file) throw Error('目标已移动或删除，没有创建替代文件。');
  const views = editors(app, file);
  if (views.length === 0) return vault.process(file, raw => {
    if (vault.getFileByPath(file.path) !== file || editors(app, file).length) throw Error('文件状态已变化，请重试保存。');
    return transform(raw);
  });
  const view = views.find(v => v === app.workspace.activeLeaf?.view) || views[0];
  // MarkdownView.data follows live edits before the debounced disk write.
  // Only a confirmed disk version or the current document is a safe base.
  const disk = normalized(await vault.read(file));
  if (view.file !== file || !editors(app, file).includes(view) || vault.getFileByPath(file.path) !== file) {
    throw Error('编辑目标已变化，请检查后重试。');
  }
  const current = view.editor.getValue();
  if (editors(app, file).some(v => v.editor.getValue() !== current)) throw Error('同一笔记的编辑窗格内容不一致，请先核对。');
  if (disk !== normalized(current) && digest(disk) !== baseline) {
    throw Error('磁盘和编辑器都有新修改，请先核对笔记再重试。');
  }
  const next = transform(current);
  if (next !== current) {
    const delta = textEdit(current, next);
    view.editor.replaceRange(delta.text, view.editor.offsetToPos(delta.start), view.editor.offsetToPos(delta.end), 'wendaflow');
    // Live Preview protects the property widget from CodeMirror edits. If the
    // exact property patch was refused, flush edits and CAS against BOTH the
    // current editor and disk before changing just this scalar on disk.
    if (view.editor.getValue() === current && delta.start <= noteInfo(current).front.length) {
      await view.save();
      return vault.process(file, raw => {
        if (vault.getFileByPath(file.path) !== file || view.file !== file || normalized(raw) !== normalized(current) ||
            editors(app, file).some(v => v.editor.getValue() !== current)) throw Error('属性正在编辑，请检查笔记后重试。');
        return transform(raw);
      });
    }
    if (normalized(view.editor.getValue()) !== normalized(next)) throw Error('编辑器尚未接受修改，请检查后重试。');
  }
  if (view.file !== file || vault.getFileByPath(file.path) !== file) throw Error('编辑目标已变化，请检查后重试。');
  await view.save();
  if (vault.getFileByPath(file.path) !== file) throw Error('文件已删除，已保留恢复记录。');
  const saved = await vault.read(file);
  if (normalized(saved) !== normalized(next) && normalized(saved) !== normalized(view.editor.getValue())) {
    throw Error('编辑器正在保存其他修改，请核对笔记后重试。');
  }
  return saved;
}

// Index only Markdown carrying wf-id. Editor events can be newer than the
// metadata cache, and a duplicate is never resolved just by array order.
export class Notes extends Observable {
  entries = new Map();
  ids = new Map();
  tickets = new Map();
  diskVersions = new WeakMap();
  writer = new Serial();
  constructor(app) { super(); this.app = app; this.vault = app.vault; }
  forget(path) {
    this.tickets.delete(path);
    const prev = this.entries.get(path);
    if (!prev) return;
    this.entries.delete(path);
    const paths = this.ids.get(prev.id);
    paths?.delete(path);
    if (!paths?.size) this.ids.delete(prev.id);
    this.changed();
  }
  rememberDisk(file, raw) {
    this.diskVersions.set(file, digest(normalized(raw)));
  }
  observeDisk(file, raw) {
    const panes = editors(this.app, file);
    if (panes.length && panes.every(v => normalized(v.editor.getValue()) === normalized(raw))) this.rememberDisk(file, raw);
  }
  async edit(file, transform) {
    const saved = await editFile(this.app, file, transform, this.diskVersions.get(file));
    this.rememberDisk(file, saved);
    return saved;
  }
  put(file, raw, persisted = true) {
    const prev = this.entries.get(file.path);
    if (persisted) this.rememberDisk(file, raw);
    if (prev?.file === file && prev.raw === raw) return prev;
    const info = noteInfo(raw, file.basename);
    if (prev && prev.id !== info.id) this.forget(file.path);
    if (!info.id) return;
    const entry = { ...info, raw, file, path: file.path };
    this.entries.set(file.path, entry);
    if (!this.ids.has(info.id)) this.ids.set(info.id, new Set());
    this.ids.get(info.id).add(file.path);
    this.changed();
    return entry;
  }
  async refresh(file, force = false) {
    if (file?.extension !== 'md') return;
    const path = file.path;
    const ticket = Symbol();
    this.tickets.set(path, ticket);
    try {
      const view = editors(this.app, file)[0];
      if (view && !this.diskVersions.has(file)) this.observeDisk(file, await this.vault.read(file));
      if (view && view.file !== file) return;
      const raw = view ? view.editor.getValue() : await (force ? this.vault.read(file) : this.vault.cachedRead(file));
      if (this.tickets.get(path) === ticket && this.vault.getFileByPath(path) === file) this.put(file, raw, !view);
    } catch {
      if (this.tickets.get(path) === ticket) this.forget(path);
    } finally { if (this.tickets.get(path) === ticket) this.tickets.delete(path); }
  }
  async index() {
    const tagged = this.vault.getMarkdownFiles().filter(file => this.app.metadataCache.getFileCache(file)?.frontmatter?.['wf-id']);
    for (let i = 0; i < tagged.length; i += 16) await Promise.all(tagged.slice(i, i + 16).map(f => this.refresh(f)));
  }
  async find(node, strict = false) {
    if (!node.noteId) return null;
    const paths = new Set([node.path, ...(this.ids.get(node.noteId) || [])]);
    if (strict || !this.ids.has(node.noteId)) {
      for (const file of this.vault.getMarkdownFiles()) {
        if (this.app.metadataCache.getFileCache(file)?.frontmatter?.['wf-id'] === node.noteId) paths.add(file.path);
      }
    }
    await Promise.all([...paths].map(async path => {
      const file = this.vault.getFileByPath(path);
      if (file) await this.refresh(file, strict); else this.forget(path);
    }));
    return this.lookup(node);
  }
  lookup(node) {
    const paths = this.ids.get(node.noteId);
    const matches = [...(paths || [])].map(path => this.entries.get(path)).filter(Boolean);
    const entry = matches.find(e => e.path === node.path) || (matches.length === 1 ? matches[0] : null);
    return { entry, matches, issue: matches.length > 1 ? '笔记标识冲突' : !entry ? '笔记缺失' : '' };
  }
  async require(node) {
    const { entry, issue } = await this.find(node, true);
    if (issue || !entry) throw Error((issue || '笔记缺失') + '，请先核对关联。');
    return entry;
  }
  mutate(node, fn) {
    return this.writer.run(async () => {
      const { file } = await this.require(node);
      const raw = await this.edit(file, current => {
        if (noteInfo(current).id !== node.noteId || this.lookup(node).issue) throw Error('标识已变化，未写入。');
        return fn(current);
      });
      this.put(file, raw);
      return raw;
    });
  }
  async create(folder, title, raw) {
    return this.writer.run(async () => {
      await ensureFolder(this.vault, folder);
      const file = await this.vault.create(freePath(this.vault, folder, title, '.md'), raw);
      return this.put(file, raw);
    });
  }
  async separateCopy(node, path) {
    return this.writer.run(async () => {
      const { matches } = await this.find(node, true);
      const file = matches.find(e => e.path === path)?.file;
      if (matches.length < 2 || !file) throw Error('冲突情况已变化，请重新核对。');
      const replacement = uid();
      const updated = await this.edit(file, raw => {
        if (noteInfo(raw).id !== node.noteId) throw Error('副本标识已改变。');
        return setProperty(raw, 'wf-id', replacement);
      });
      this.put(file, updated);
    });
  }
  async reconnect(node, path) {
    return this.writer.run(async () => {
      const found = await this.find(node, true);
      if (found.matches.length) throw Error('原文件已出现，请重新检查。');
      const file = this.vault.getFileByPath(vaultPath(path));
      if (file?.extension !== 'md') throw Error('请选择库内 Markdown 笔记。');
      const updated = await this.edit(file, raw => {
        const info = noteInfo(raw);
        if (info.id || /wf-id\s*['"]?\s*:/.test(info.front)) throw Error('这篇笔记已有标识，未覆盖。');
        return setProperty(raw, 'wf-id', node.noteId);
      });
      return this.put(file, updated);
    });
  }
  async open(node) {
    const { file } = await this.require(node);
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType('markdown').find(l => l.view.file === file || l.getViewState().state?.file === file.path);
    if (!leaf) {
      leaf = ws.getLeaf('split', 'vertical');
      await leaf.openFile(file, { active: true });
    }
    await ws.revealLeaf(leaf);
    if (leaf.view.file === file && leaf.view.getMode?.() === 'preview') {
      await leaf.view.setState({ ...leaf.view.getState(), mode: 'source' }, { history: false });
    }
    ws.setActiveLeaf(leaf, { focus: true });
    return leaf;
  }
}

import { NodeHistory } from '../../src/canvas/history.mjs';
import { decode, encode, newCanvas, uid, dirname, inDir, safeName, vaultPath, nextRoute, frozenPoint } from './document.mjs';
import { references } from './deletion.mjs';
import { cardName, displayTitle, shortText, summarize } from './summary.mjs';
import { firstTitle, noteInfo, makeNote, setProperty } from './markdown.mjs';
import { tree, placeNode, removeNodes, measuredLayout } from './graph.mjs';
import { Observable, Serial, cardKey } from './local.mjs';
import { ensureFolder, freePath } from './notes.mjs';

export class Board extends Observable {
  history = new NodeHistory();
  queue = new Serial();
  dirty = false;
  issue = '';
  deleted = false;
  constructor(hub, file, raw) {
    super();
    this.hub = hub; this.file = file; this.raw = raw; this.doc = decode(raw);
  }
  get id() { return this.doc.id; }
  node(id) {
    if (this.indexed !== this.doc.nodes) {
      this.indexed = this.doc.nodes;
      this.byId = new Map(this.indexed.map(n => [n.id, n]));
    }
    return this.byId.get(id);
  }
  card(id) {
    const record = this.hub.journal.get(this.id, id), n = this.node(id);
    // An external file edit must not attach a private thread to another note.
    return n && record?.noteId !== n.noteId ? undefined : record;
  }
  assertLive() {
    if (this.deleted || this.hub.vault.getFileByPath(this.file.path) !== this.file) throw Error('画布文件已移除，已停止写入。');
    if (this.issue) throw Error(this.issue);
  }
  update(patch) {
    this.assertLive();
    this.doc = { ...this.doc, ...patch };
    this.dirty = true;
    this.changed();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush().catch(() => {}), 220);
  }
  change(reduce, record = true) {
    const before = this.doc.nodes, nodes = reduce(before);
    if (nodes === before) return;
    this.assertLive();
    if (record) this.history.record(before, nodes);
    this.update({ nodes });
  }
  patch(id, patch, record) { this.change(ns => ns.map(n => n.id === id ? { ...n, ...patch } : n), record); }
  undo() { this.change(ns => this.history.undo(ns), false); }
  redo() { this.change(ns => this.history.redo(ns), false); }
  measure(sizes) { this.change(ns => measuredLayout(ns, sizes), false); }
  reveal(id) {
    const graph = tree(this.doc.nodes);
    if (graph.visible.has(id)) return;
    const ancestors = graph.ancestors(id);
    const expand = new Set(ancestors.filter(n => n.edgeKind === 'branch').map(n => n.parentId));
    this.change(nodes => nodes.map(n => expand.has(n.id) ? { ...n, folded: false } : n));
  }
  flush() {
    clearTimeout(this.timer);
    return this.queue.run(async () => {
      if (!this.dirty) return;
      this.assertLive();
      const doc = this.doc, revision = doc.revision + 1;
      const next = encode({ ...doc, revision });
      try {
        this.writing = next;
        await this.hub.vault.process(this.file, raw => {
          this.assertLive();
          if (raw !== this.raw) throw Error('画布已在别处修改。');
          return next;
        });
        this.raw = next;
        this.dirty = doc !== this.doc;
        this.doc = { ...this.doc, revision };
      } catch {
        this.issue = '画布保存失败或存在外部修改。请重试、另存副本或重新载入。';
        throw Error(this.issue);
      } finally {
        this.writing = null;
        this.changed();
      }
    });
  }
  async checkExternal(reload = false) {
    const raw = await this.hub.vault.read(this.file);
    if (!reload && (this.raw === raw || this.writing === raw)) return;
    if (!reload && (this.dirty || this.writing)) {
      this.issue = '检测到画布外部修改。请另存副本或重新载入。'; this.changed(); return;
    }
    const doc = decode(raw);
    if (doc.id !== this.id) throw Error('画布标识已变更，拒绝替换当前会话。');
    this.history = new NodeHistory();
    this.issue = ''; this.doc = doc; this.raw = raw; this.dirty = false;
    this.changed();
    await this.resolveFiles();
  }
  async retry() {
    if (this.deleted) throw Error('原画布已被移除，请另存副本。');
    if (await this.hub.vault.read(this.file) !== this.raw) throw Error('原文件版本已变化，不能直接覆盖。');
    this.issue = ''; this.changed();
    return this.flush();
  }
  async resolveFiles() {
    for (const n of this.doc.nodes) {
      if (n.noteId) await this.hub.notes.find(n);
    }
    this.syncPaths();
  }
  syncPaths() {
    if (this.deleted || this.issue || this.hub.closed) return;
    let changed = false;
    const nodes = this.doc.nodes.map(n => {
      if (!n.noteId) return n;
      const { entry, issue } = this.hub.notes.lookup(n);
      if (!entry || issue || entry.path === n.path) return n;
      changed = true;
      return { ...n, path: entry.path };
    });
    if (changed) this.update({ nodes });
  }
  inherited(parent) {
    let n = parent;
    while (n?.type === 'thought' && !this.card(n.id)) n = this.node(n.parentId);
    return n ? frozenPoint(this.card(n.id)) : null;
  }
  async textChain(parent) {
    const parts = [];
    for (let n = parent; n?.type === 'thought'; n = this.node(n.parentId)) {
      const entry = await this.hub.notes.require(n);
      const body = entry.body.replace(/^# [^\n]*\r?\n/, '').trim();
      if (body) parts.unshift(body);
    }
    return parts.join('\n\n');
  }
  create({ type = 'conversation', parentId, kind, title = '', question = '', quote = '', content = '', x = 0, y = 0, width, height, base }) {
    this.assertLive();
    const parent = this.node(parentId);
    if (parentId && (!parent || !['continue', 'branch'].includes(kind))) throw Error('父节点已移除。');
    const inherited = parent ? (base === undefined ? this.inherited(parent) : frozenPoint({ base })) : null;
    return this.hub.structure.run(async () => {
      this.assertLive();
      if (parent && !this.node(parent.id)) throw Error('父节点已移除。');
      const id = uid(), noteId = uid();
      const label = firstTitle(title || question || (type === 'thought' ? content : ''), type);
      const counters = { ...this.doc.counters };
      const n = { id, type, x, y, width: width || (type === 'diagram' ? 580 : 352),
        ...(height ? { height } : {}), ...(parent ? { parentId, edgeKind: kind } : {}) };
      if (type === 'group') n.label = label;
      else {
        n.route = nextRoute(counters, parent, kind);
        n.summary = type === 'conversation' && question && !title ? shortText(question) : shortText(label);
        const filename = cardName(this.doc.name, n.route, n.summary);
        if (type === 'conversation') {
          if (!title) n.untitled = true;
          const prefix = await this.textChain(parent);
          await this.hub.journal.set(this.id, id, { noteId, base: inherited, prefix, draft: question, quote, phase: 'empty' });
        } else if (type === 'thought') {
          await this.hub.journal.set(this.id, id, { noteId, base: inherited, phase: 'text' });
        }
        const entry = await this.hub.notes.create(dirname(this.file.path), filename,
          makeNote(noteId, type, n.summary, content));
        n.noteId = noteId; n.path = entry.path;
      }
      this.update({ counters });
      const placed = placeNode(this.doc.nodes, n);
      this.change(nodes => [...nodes.map(old => old.id === parentId && kind === 'branch' && old.folded ? { ...old, folded: false } : old), placed]);
      await this.flush();
      return placed;
    });
  }
  async renameNote(n, summary, refs) {
    const { app, notes, vault } = this.hub;
    if (refs.incomplete || refs.shared.has(n.noteId)) throw Error('笔记共享或无法核实，已保留原名。');
    const { file } = await notes.require(n);
    this.assertLive();
    if (this.node(n.id)?.noteId !== n.noteId) throw Error('节点已改变。');
    const old = file.path, dir = dirname(old), label = cardName(this.doc.name, n.route, summary);
    if (file.basename !== label && !(file.basename.startsWith(label + ' ') && /^\d+$/.test(file.basename.slice(label.length + 1)))) {
      const dest = freePath(vault, dir, label, '.md');
      if (vault.getAbstractFileByPath(dest) || vault.getFileByPath(old) !== file) throw Error('目标已改变。');
      try { await app.fileManager.renameFile(file, dest); }
      finally {
        if (old !== file.path) { notes.forget(old); await notes.refresh(file, true); this.syncPaths(); }
      }
      if (file.path !== dest) throw Error('笔记改名未完成。');
    }
    const oldTitle = n.summary;
    this.patch(n.id, { path: file.path, summary, untitled: false }, false);
    // The filename and identity are already committed. Preserve divergent
    // editor contents and avoid treating an optional heading edit as a rename failure.
    if (oldTitle && oldTitle !== summary) await notes.mutate(n, raw => {
      const { front, body } = noteInfo(raw);
      return body.split(/\r?\n/, 1)[0] === '# ' + oldTitle ? front + '# ' + summary + body.slice(oldTitle.length + 2) : raw;
    }).catch(() => {});
  }
  async titleQuestion(node, question) {
    const original = this.node(node.id);
    if (!original || (!original.untitled && original.summary)) return;
    const local = shortText(question), config = this.hub.settings.summary;
    const apply = (summary, refresh) => this.hub.structure.run(async () => {
      const n = this.node(node.id);
      if (n?.noteId !== node.noteId || (refresh ? n.summary !== local || n.untitled : !n.untitled && n.summary)) return false;
      if (n.summary === summary) this.patch(n.id, { untitled: false }, false);
      else {
        try { await this.renameNote(n, summary, await references(this.hub, this.file, new Set([n.id]))); }
        catch {
          // A missing or shared file must not discard the selected title. A
          // later rename to the same board name can retry the pending filename.
          if (this.node(n.id)?.noteId !== n.noteId) return false;
          this.patch(n.id, { summary, untitled: false }, false);
          this.hub.warn?.('已更新标题。请核对关联后使用「重命名画布」重试同步笔记名。');
        }
      }
      await this.flush();
      return true;
    });
    if (await apply(local, false) && config?.enabled === true) {
      void summarize(question, config, this.hub.app.secretStorage).then(summary => {
        if (summary !== local && !this.hub.closed && !this.deleted) return apply(summary, true);
      }).catch(() => this.hub.warn?.('第三方摘要未能同步到笔记，请核对关联。'));
    }
  }
  rename(value) {
    return this.hub.structure.run(async () => {
      this.assertLive(); await this.flush();
      const name = safeName(value, '未命名画布'), { app, vault } = this.hub;
      const refs = await references(this.hub, this.file, new Set(this.doc.nodes.map(n => n.id)));
      const old = this.file.path, dest = inDir(dirname(old), name + '.wflow');
      if (await vault.read(this.file) !== this.raw) throw Error('画布已在别处修改，请重新载入。');
      if (old !== dest) {
        if (vault.getAllLoadedFiles().some(f => f.path.toLowerCase() === dest.toLowerCase())) throw Error('已有同名画布或仅大小写不同，请换一个名称。');
        await app.fileManager.renameFile(this.file, dest);
        if (this.file.path !== dest) throw Error('画布文件改名未完成。');
      }
      this.update({ name }); await this.flush();
      const failed = [], counts = new Map();
      for (const n of this.doc.nodes) counts.set(n.noteId, (counts.get(n.noteId) || 0) + 1);
      for (const n of this.doc.nodes) {
        if (!n.noteId) continue;
        try {
          if (counts.get(n.noteId) > 1) throw Error('共享笔记');
          const untitled = n.untitled || (!n.summary && this.card(n.id)?.phase === 'empty');
          const summary = n.summary || displayTitle(n, await this.hub.notes.require(n));
          await this.renameNote(n, summary, refs);
          if (untitled) this.patch(n.id, { untitled }, false);
        } catch { failed.push(n.path); }
      }
      this.history = new NodeHistory();
      await this.resolveFiles(); await this.flush(); this.hub.changed();
      return failed;
    });
  }
  async setState(id, state) {
    const node = this.node(id);
    if (node?.type !== 'conversation') throw Error('仅对话卡有理解程度。');
    await this.hub.notes.mutate(node, raw => setProperty(raw, '理解程度', state));
  }
  async detachNodes(ids, noteTrash) {
    // Commit the structural change first. A rejected CAS must leave the live
    // nodes and undo history intact, even when the user opted into trash.
    return this.queue.run(async () => {
      this.assertLive();
      const before = this.doc, nodes = removeNodes(before.nodes, ids);
      const next = { ...before, nodes, revision: before.revision + 1 };
      const raw = encode(next);
      this.writing = raw;
      try {
        await this.hub.vault.process(this.file, current => {
          this.assertLive();
          if (current !== this.raw || before !== this.doc || this.dirty) throw Error('画布已变化。');
          return raw;
        });
        this.raw = raw;
        const latest = this.doc;
        const remaining = latest === before ? nodes : removeNodes(latest.nodes, ids);
        if (noteTrash) this.history = new NodeHistory();
        else this.history.record(latest.nodes, remaining);
        this.doc = { ...latest, nodes: remaining, revision: next.revision };
        this.changed();
      } catch {
        throw Error('画布保存失败或版本已变化，未回收笔记。请重新核对删除范围。');
      } finally { this.writing = null; }
    });
  }
  stop() { clearTimeout(this.timer); this.deleted = true; this.changed(); }
}

export class Boards extends Observable {
  loaded = new Map();
  opening = new Map();
  structure = new Serial();
  constructor(app, notes, journal, settings) {
    super(); this.app = app; this.vault = app.vault; this.notes = notes;
    this.journal = journal; this.settings = settings;
    this.unsubscribe = notes.subscribe(() => {
      clearTimeout(this.indexTimer);
      this.indexTimer = setTimeout(() => { for (const board of this.loaded.values()) board.syncPaths(); }, 100);
    });
  }
  files() { return this.vault.getFiles().filter(file => file.extension === 'wflow'); }
  async list() {
    const list = [];
    for (const file of this.files()) {
      try {
        const loaded = this.loaded.get(file);
        const doc = loaded?.doc || decode(await this.vault.read(file));
        list.push({ file, doc, issue: loaded?.issue || '' });
      } catch { list.push({ file, issue: '无法读取画布' }); }
    }
    return list;
  }
  async open(file) {
    if (this.loaded.has(file)) return this.loaded.get(file);
    if (this.opening.has(file)) return this.opening.get(file);
    const load = (async () => {
      const board = new Board(this, file, await this.vault.read(file));
      if ((await this.list()).some(entry => entry.file !== file && entry.doc?.id === board.id)) {
        throw Error('存在相同标识的画布副本。请使用导入副本功能赋予新标识。');
      }
      this.loaded.set(file, board);
      await board.resolveFiles();
      return board;
    })();
    this.opening.set(file, load);
    try { return await load; } finally { this.opening.delete(file); }
  }
  async create(title, source) {
    return this.structure.run(async () => {
      const name = safeName(title, '未命名画布'), dir = vaultPath(this.settings.folder);
      const folder = freePath(this.vault, dir, name);
      await ensureFolder(this.vault, inDir(folder, 'attachments'));
      const next = newCanvas(name);
      if (source) {
        next.nodes = source.doc.nodes; next.counters = source.doc.counters;
        next.viewport = source.doc.viewport;
        await this.journal.transact(state => {
          for (const n of next.nodes) {
            const card = source.card(n.id);
            if (card) state.cards[cardKey(next.id, n.id)] = { ...card, phase: card.phase === 'sending' ? 'interrupted' : card.phase };
          }
        });
      }
      const file = await this.vault.create(inDir(folder, name + '.wflow'), encode(next));
      this.changed();
      return this.open(file);
    });
  }
  removed(file) {
    this.loaded.get(file)?.stop(); this.loaded.delete(file); this.changed();
  }
  close() {
    this.closed = true;
    clearTimeout(this.indexTimer); this.unsubscribe();
    for (const board of this.loaded.values()) {
      clearTimeout(board.timer);
      if (board.dirty && !board.deleted) void board.flush().catch(() => {});
    }
  }
}

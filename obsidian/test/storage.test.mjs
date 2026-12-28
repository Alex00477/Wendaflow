import test from 'node:test';
import assert from 'node:assert/strict';
import { lab } from './lab.mjs';
import { appendAnswer, noteInfo } from '../src/markdown.mjs';
import { Journal } from '../src/local.mjs';
import { uid, decode } from '../src/document.mjs';
import { insertLink, related } from '../src/related.mjs';
import { deleteConfirmed, planDeletion, retryBatch } from '../src/deletion.mjs';
import { readPackage, previewImport, previewImports, importConfirmed } from '../src/import.mjs';
import { storedZip } from '../../src/canvas/zip.mjs';

const point = { threadId: 'thread', turnId: 'A' };

test('A01 shared board, compare-and-swap failure, save copy and explicit reload', async t => {
  const { board, hub, vault } = await lab(t);
  assert.equal(await hub.open(board.file), board);
  const n = await board.create({ title: 'A' });
  board.patch(n.id, { width: 555 });
  const external = board.raw.replace('Lab', 'Externally changed');
  board.file.raw = external;
  await assert.rejects(board.flush(), /保存失败/);
  await assert.rejects(board.retry(), /版本/);
  assert.equal(await vault.read(board.file), external);
  const copy = await hub.create('Copy', board);
  assert.equal(copy.node(n.id).width, 555); assert.notEqual(copy.id, board.id);
  await board.checkExternal(true);
  assert.equal(board.doc.name, 'Externally changed');
});

test('A02 each content card owns a note, groups own none, reserved titles get safe unique names', async t => {
  const { board, vault } = await lab(t);
  const nodes = [];
  for (const type of ['conversation', 'thought', 'diagram', 'group']) nodes.push(await board.create({ type, title: 'CON' }));
  assert.equal(vault.getMarkdownFiles().length, 3);
  assert.equal(new Set(nodes.slice(0, 3).map(n => n.noteId)).size, 3);
  assert.match(nodes[1].path, /_CON 2\.md$/); assert.equal(nodes[3].path, undefined);
  assert.equal(decode(board.file.raw).nodes.length, 4);
});

test('A05/A06 snapshots persist independently through siblings, removing a parent and reloading the journal', async t => {
  const { board, journal, dir } = await lab(t);
  const parent = await board.create({});
  const empty = await board.create({ parentId: parent.id, kind: 'continue' });
  await journal.set(board.id, parent.id, { phase: 'saved', head: point });
  const a = await board.create({ parentId: parent.id, kind: 'continue' });
  const b = await board.create({ parentId: parent.id, kind: 'branch' });
  await journal.set(board.id, parent.id, { head: { ...point, turnId: 'B' } });
  await journal.set(board.id, a.id, { head: { threadId: 'a', turnId: 'C' } });
  const plan = await planDeletion(board, new Set([parent.id]));
  await deleteConfirmed(board, plan, true);
  const local = await Journal.open(dir, dir);
  assert.equal(local.get(board.id, empty.id).base, null);
  assert.deepEqual(local.get(board.id, a.id).base, point);
  assert.deepEqual(local.get(board.id, b.id).base, point);
  assert.equal(board.node(b.id).parentId, undefined);
  assert.equal(board.doc.nodes.length, 3);
});

test('A07 active editor gets only the appended range, divergent editors stop the write', async t => {
  const { board, notes, vault, leaves } = await lab(t);
  const node = await board.create({});
  const file = vault.getFileByPath(node.path);
  let contents = file.raw + 'unsaved edit\n', start;
  const view = { getMode: () => 'source', file, editor: { getValue: () => contents, offsetToPos: n => n,
    replaceRange: (s, a, b) => { start = a; contents = contents.slice(0, a) + s + contents.slice(b); } },
    save: () => { file.raw = contents; } };
  leaves.push({ view });
  const req = { id: uid(), noteId: node.noteId, question: 'one', answer: 'two' };
  const originalLength = contents.length;
  await notes.mutate(node, raw => appendAnswer(raw, req));
  assert.equal(start, originalLength); assert.match(file.raw, /unsaved edit/);
  leaves.push({ view: { ...view, editor: { getValue: () => 'divergent' } } });
  await assert.rejects(board.setState(node.id, '已理解'), /不一致/);
});

test('A08 moves, conflict separation, missing placeholder and deliberate reconnection', async t => {
  const { board, notes, vault } = await lab(t);
  const node = await board.create({});
  const original = vault.getFileByPath(node.path);
  const copy = await vault.create('copy.md', original.raw);
  await assert.rejects(board.setState(node.id, '已理解'), /冲突/);
  assert.equal(notes.lookup(node).entry.file, original);
  await notes.separateCopy(node, copy.path);
  assert.notEqual(noteInfo(copy.raw).id, node.noteId);
  vault.move(original, 'renamed.md'); notes.forget(node.path);
  await notes.refresh(original); board.syncPaths();
  assert.equal(board.node(node.id).path, original.path);
  await board.setState(node.id, '暂时搁置');
  assert.equal(noteInfo(original.raw).state, '暂时搁置');
  await vault.trash(original, false); notes.forget(original.path);
  await assert.rejects(board.setState(node.id, '已理解'), /缺失/);
  const replacement = await vault.create('found.md', '[[preserved]]');
  await notes.reconnect(board.node(node.id), replacement.path);
  assert.equal(noteInfo(replacement.raw).id, node.noteId); assert.match(replacement.raw, /preserved/);
});

test('A09 cancellation performs no writes, default retains notes and children, no attachment cascade', async t => {
  const { board, vault } = await lab(t);
  const root = await board.create({});
  const child = await board.create({ parentId: root.id, kind: 'branch' });
  const asset = await vault.create('unused.png', 'keep');
  const input = vault.writes.length;
  const plan = await planDeletion(board, new Set([root.id]));
  assert.equal(vault.writes.length, input); assert.equal(board.doc.nodes.length, 2);
  await deleteConfirmed(board, plan);
  assert.equal(board.node(child.id).x, child.x); assert.equal(board.node(child.id).parentId, undefined);
  assert.deepEqual(vault.trashLog, []);
  await deleteConfirmed(board, await planDeletion(board));
  assert.deepEqual(vault.trashLog, [board.file.path]); assert.equal(vault.getMarkdownFiles().length, 2);
  assert.equal(vault.getFileByPath(asset.path), asset);
});

test('A09 shared notes are skipped, identity changes are preserved, partial trash can be retried', async t => {
  const { board, vault, hub } = await lab(t);
  const a = await board.create({});
  await hub.create('Other', board);
  const b = await board.create({}), c = await board.create({});
  const plan = await planDeletion(board);
  assert.match(plan.targets[0].reason, /其他/);
  vault.getFileByPath(b.path).raw += 'new edit'; vault.failed.add(c.path);
  const batch = await deleteConfirmed(board, plan, true);
  assert.deepEqual(batch.targets.map(t => t.status), ['skipped', 'skipped', 'failed']);
  assert.ok(vault.getFileByPath(a.path)); assert.ok(vault.getFileByPath(b.path));
  vault.failed.clear(); await retryBatch(hub, batch.id);
  assert.deepEqual(vault.trashLog, [board.file.path, c.path]);
});

test('A09 concurrent canvas edits and unavailable trash stop before touching any notes', async t => {
  const { board, vault } = await lab(t);
  const n = await board.create({});
  const plan = await planDeletion(board);
  board.patch(n.id, { x: 200 });
  await assert.rejects(deleteConfirmed(board, plan, true), /变化/);
  vault.failed.add(board.file.path);
  await assert.rejects(deleteConfirmed(board, await planDeletion(board), true), /回收站/);
  assert.deepEqual(vault.trashLog, []); assert.ok(vault.getFileByPath(n.path));
});

test('A10 read-only local candidates, explicit link insertion, duplicate suppression and empty results', async t => {
  const { board, vault, hub } = await lab(t);
  const parent = await board.create({ title: 'Python', content: '#python' });
  const child = await board.create({ title: '变量', parentId: parent.id, kind: 'continue' });
  const unrelated = await vault.create('无关.md', '');
  const file = vault.getFileByPath(parent.path);
  const count = vault.writes.length;
  const matches = await related(hub, file);
  assert.equal(matches.length, 1); assert.equal(matches[0].node.id, child.id);
  assert.ok(matches[0].reasons.includes('同画布父子'));
  assert.deepEqual(await related(hub, unrelated), []); assert.equal(vault.writes.length, count);
  assert.equal(await insertLink(hub, file, matches[0]), true);
  assert.equal(await insertLink(hub, file, matches[0]), false);
  assert.equal(file.raw.match(/\[\[Lab - 0 - 变量\]\]/g).length, 1);
});

function fixture() {
  return { format: 'branchspace-wdf', version: 1, canvas: { name: '迁移' }, collapsedIds: ['a'], nodes: [
    { id: 'a', type: 'conversation', title: '第一', prompt: 'new', content: '答复', codex: { head: point },
      previousAnswers: [{ prompt: 'old', content: '旧回答' }], modelKey: 'private-value', understanding: 'understood',
      attachments: [{ name: 'memo', text: 'hello' }, { name: 'missing' }] },
    { id: 'b', parentId: 'a', edgeKind: 'trunk', type: 'conversation', title: '第二', content: '旧卡', extraParentIds: ['c'] },
    { id: 'c', parentId: 'a', edgeKind: 'branch', type: 'conversation', title: '第三', content: '旧卡', execution: { events: ['private-value'] } },
    { id: 'd', type: 'diagram', title: '图', diagramSvg: '<svg><rect/></svg>' },
    { id: 'g', type: 'group', title: '框' },
  ] };
}

test('A14 web ZIP import, historical content, missing records, static relations, safe repeat', async t => {
  const { hub, vault } = await lab(t);
  const source = JSON.stringify(fixture());
  const bytes = new Uint8Array(await storedZip([{ name: 'one.wdf', data: source }]).arrayBuffer());
  const [input] = readPackage(bytes, 'pack.zip');
  const count = vault.writes.length;
  const preview = await previewImport(hub, input);
  assert.equal(vault.writes.length, count); assert.equal(preview.histories, 1); assert.equal(preview.attachments, 1);
  assert.equal(preview.native, 1); assert.equal(preview.edges, 2); assert.ok(preview.manifest.warnings.length >= 3);
  const board = await importConfirmed(hub, preview);
  const [a, b, c, d] = board.doc.nodes;
  assert.equal(a.folded, true); assert.equal(b.edgeKind, 'continue'); assert.equal(c.edgeKind, 'branch');
  assert.equal(board.card(b.id).phase, 'legacy'); assert.deepEqual(board.card(a.id).head, point);
  assert.match(vault.getFileByPath(a.path).raw, /旧回答/); assert.match(vault.getFileByPath(a.path).raw, /已理解/);
  assert.match(vault.getFileByPath(d.path).raw, /<rect/);
  assert.doesNotMatch(JSON.stringify(vault.getFiles()), /private-value/);
  const writes = vault.writes.length;
  assert.equal(await importConfirmed(hub, await previewImport(hub, input)), board);
  assert.equal(vault.writes.length, writes); assert.equal(JSON.stringify(input.payload), source);
  bytes[45] ^= 1;
  assert.throws(() => readPackage(bytes, 'pack.zip'), /校验/);
});

test('A14 a web ZIP with colliding canvas names and duplicate entries reserves each directory once', async t => {
  const { hub, vault } = await lab(t);
  const a = fixture(), b = fixture();
  a.canvas.id = 'first'; b.canvas.id = 'second';
  b.nodes[0].title = '独立副本';
  const bytes = new Uint8Array(await storedZip([a, b, a].map((payload, i) => ({ name: i + '.wdf', data: JSON.stringify(payload) }))).arrayBuffer());
  const inputs = readPackage(bytes, 'web.zip');
  const count = vault.writes.length, preview = await previewImports(hub, inputs);
  assert.equal(vault.writes.length, count); assert.equal(preview.length, 2);
  assert.notEqual(preview[0].manifest.folder, preview[1].manifest.folder);
  assert.match(preview[0].conflicts.join(' '), /只导入一次/);
  assert.match(preview[1].conflicts.join(' '), /同名目录/);
  for (const plan of preview) await importConfirmed(hub, plan);
  assert.equal(vault.getMarkdownFiles().length, 8);
  const writes = vault.writes.length;
  for (const plan of await previewImports(hub, inputs)) await importConfirmed(hub, plan);
  assert.equal(vault.writes.length, writes);
});

test('A14 interrupted imports reuse stable mapping and never overwrite an unexpected file', async t => {
  const { hub, vault } = await lab(t);
  const input = { payload: fixture(), label: 'Lab' };
  const before = await previewImport(hub, input);
  const path = before.board.nodes[1].path;
  vault.failed.add(path);
  await assert.rejects(importConfirmed(hub, before));
  vault.failed.clear();
  const colliding = await vault.create(path, 'user content');
  await assert.rejects(importConfirmed(hub, await previewImport(hub, input)), /冲突/);
  assert.equal(colliding.raw, 'user content'); vault.move(colliding, 'moved.md');
  const board = await importConfirmed(hub, await previewImport(hub, input));
  assert.equal(board.id, before.board.id); assert.equal(vault.getMarkdownFiles().length, 5);
});


test('A09 a rejected canvas write preserves the live selection, undo history and all files', async t => {
  const { board, vault } = await lab(t);
  const parent = await board.create({ title: 'Root' });
  const child = await board.create({ parentId: parent.id, kind: 'continue' });
  const plan = await planDeletion(board, new Set([parent.id]));
  const before = board.doc, history = board.history.past.length;
  vault.failed.add(board.file.path);
  await assert.rejects(deleteConfirmed(board, plan, true), /未回收/);
  assert.equal(board.doc, before);
  assert.equal(board.node(child.id).parentId, parent.id);
  assert.equal(board.history.past.length, history);
  assert.equal(board.dirty, false); assert.deepEqual(vault.trashLog, []);
  vault.failed.clear();
  await deleteConfirmed(board, await planDeletion(board, new Set([parent.id])), true);
  assert.equal(board.node(child.id).parentId, undefined);
  assert.deepEqual(vault.trashLog, [parent.path]);
});

test('A06 replacing an external note association cannot reassign a saved thread', async t => {
  const { board, journal } = await lab(t);
  const original = await board.create({}), other = await board.create({});
  await journal.set(board.id, original.id, { phase: 'saved', head: point });
  const json = JSON.parse(board.raw);
  Object.assign(json.nodes[0], { noteId: other.noteId, path: other.path });
  board.file.raw = JSON.stringify(json);
  await board.checkExternal();
  assert.equal(board.card(original.id), undefined);
  assert.deepEqual(journal.get(board.id, original.id).head, point);
});

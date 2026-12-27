import test from 'node:test';
import assert from 'node:assert/strict';
import { edgeWidth } from '../../src/canvas/conversation-tree.mjs';
import { tree, tidy, measuredLayout, edgePath, placeNode, removeNodes, overlaps, edgeColor, frame, zoomAt } from '../src/graph.mjs';
import { newCanvas, encode, decode, uid, frozenPoint, safeName, vaultPath } from '../src/document.mjs';
import { makeNote, noteInfo, setProperty, appendAnswer, textEdit, STATES } from '../src/markdown.mjs';

function example() {
  const nodes = [];
  function add(parent, kind) {
    const i = nodes.length;
    const n = placeNode(nodes, { id: uid(), type: 'conversation', x: 0, y: 0, noteId: uid(), path: i + '.md',
      width: 256 + (i % 4) * 87, measured: 156 + i * 20, parentId: parent?.id, edgeKind: kind });
    nodes.push(n);
    return n;
  }
  const root = add();
  add(root, 'continue'); add(root, 'continue');
  const orange = add(root, 'branch'); add(root, 'branch');
  add(orange, 'continue'); add(orange, 'continue');
  let deep = orange;
  for (let i = 0; i < 8; i++) deep = add(deep, 'branch');
  add(deep, 'continue');
  return nodes;
}

function separated(nodes) {
  for (const [i, n] of nodes.entries()) {
    for (const other of nodes.slice(0, i)) assert.equal(overlaps(n, other), false, 'overlap at ' + i);
  }
}

test('A03 multiple paths, measured dimensions and semantic depth survive tidy and reload', () => {
  const original = example();
  const resized = measuredLayout(original, new Map(original.map((n, i) => [n.id, i % 2 ? 678 : 235])));
  for (const nodes of [original, resized, tidy(resized), decode(encode({ ...newCanvas('test'), nodes: tidy(resized) })).nodes]) {
    separated(nodes);
    const { levels, byId } = tree(nodes);
    assert.deepEqual(nodes.map(n => levels.get(n.id)), [0, 0, 0, 1, 1, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9]);
    assert.equal(edgeColor(9), edgeColor(6));
    assert.notEqual(edgeColor(9), edgeColor(0));
    for (const child of nodes.slice(1)) {
      const parent = byId.get(child.parentId);
      assert.match(edgePath(parent, child), child.edgeKind === 'continue' ? /^M [^CLQ]* L [^CLQ]+$/ : / [CQ] /);
    }
  }
  assert.equal(edgeWidth(0), 6);
  const first = original[1];
  assert.equal(first.y + first.measured / 2, original[0].y + original[0].measured / 2);
  assert.match(edgePath(original[0], { ...first, x: -1000, y: 85 }), / L /);
  assert.match(edgePath(original[0], { ...first, edgeKind: 'branch' }), / Q /);
});

test('A04 folding only affects direct branch subtrees, retaining internal flags and both continued paths', () => {
  const nodes = example();
  nodes[3].folded = nodes[0].folded = true;
  const visible = () => nodes.map((n, i) => tree(nodes).visible.has(n.id) ? i : null).filter(Number.isInteger);
  assert.deepEqual(visible(), [0, 1, 2]);
  nodes[0].folded = false;
  assert.deepEqual(visible(), [0, 1, 2, 3, 4, 5, 6]);
  nodes[3].folded = false; nodes[11].folded = true;
  const copy = decode(encode({ ...newCanvas('test'), nodes })).nodes;
  assert.equal(tree(copy).visible.has(nodes[12].id), false);
  assert.equal(tree(copy).visible.has(nodes[11].id), true);
  assert.deepEqual(removeNodes(nodes, new Set([nodes[0].id])).filter(n => !n.parentId).map(n => n.id), nodes.slice(1, 5).map(n => n.id));
});

test('A01 zoom preserves pointer focus, layout handles very long imported paths', () => {
  const z = zoomAt({ x: -10, y: 12, zoom: 1 }, { x: 20, y: 22 }, 2);
  assert.deepEqual(z, { x: -40, y: 2, zoom: 2 });
  const long = Array.from({ length: 10000 }, (_, i) => ({ id: String(i), parentId: i ? String(i - 1) : null,
    edgeKind: 'continue', x: 0, y: 0, width: 300 }));
  const laidOut = tidy(long);
  assert.ok(laidOut.at(-1).x > 3000000);
  assert.ok(frame(laidOut, { width: 500, height: 700 }).zoom > 0);
});

test('A01 canvas serialization is a strict whitelist, supports trunk and rejects cycles or traversal', () => {
  const nodes = example();
  nodes[1].edgeKind = 'trunk'; nodes[0].codex = { head: 'secret' }; nodes[0].text = 'secret';
  const raw = encode({ ...newCanvas('test'), nodes, token: 'secret' });
  assert.doesNotMatch(raw, /secret/);
  assert.equal(decode(raw).nodes[1].edgeKind, 'continue');
  nodes[0].parentId = nodes[1].id; nodes[0].edgeKind = 'continue';
  assert.throws(() => encode({ ...newCanvas('test'), nodes }));
  for (const path of ['../notes', 'C:/notes', '.obsidian/x', 'a//b', 'aux/a', '/root']) assert.throws(() => vaultPath(path));
  assert.equal(safeName('NUL'), '_NUL'); assert.equal(safeName('a<:*b?'), 'a b');
  assert.equal(Array.from(safeName('文'.repeat(100))).length, 56);
});

test('A05 checkpoints are copied values and never inferred from text', () => {
  const card = { head: { threadId: 't', turnId: 'original' }, base: { threadId: 'x', turnId: 'y' } };
  const child = frozenPoint(card);
  card.head.turnId = 'later';
  assert.equal(child.turnId, 'original'); assert.equal(frozenPoint({ prompt: 'text' }), null);
  assert.throws(() => frozenPoint({ head: { threadId: 'invalid' } }));
});

test('A08 preserve quoted # signs, unrelated fields, comments and mixed line endings', () => {
  const raw = '---\r\nwf-id: ' + uid() + '\ntitle: "one # two" # keep\r\n理解程度: "未知 # 内容"   # note\nextra: [1, 2]\r\n---\n# Title';
  assert.equal(noteInfo(raw).title, 'one # two');
  assert.equal(noteInfo(raw).state, '未知 # 内容');
  assert.equal(setProperty(raw, '理解程度', STATES[1]), raw.replace('"未知 # 内容"', STATES[1]));
  assert.throws(() => setProperty(raw.replace('"未知 # 内容"', '"unfinished'), '理解程度', STATES[1]), /单行值/);
  assert.throws(() => setProperty(raw.replace('extra:', '理解程度:'), '理解程度', STATES[1]), /多次/);
});

test('A07 append once using request identity, preserve edits, unknown properties, links and attachment refs', () => {
  const id = uid();
  const raw = makeNote(id, 'conversation', '变量', '[[A]] 和 ![[x.png]]').replace('理解程度: 尚未理解', 'aliases: [a, b]\n理解程度: 不确定 # 本地\nother: unknown').replaceAll('\n', '\r\n');
  assert.equal(noteInfo(raw).state, '不确定');
  const updated = setProperty(raw, '理解程度', STATES[1]);
  assert.equal(updated, raw.replace('不确定', '已理解'));
  const delta = textEdit(raw, updated);
  assert.equal(raw.slice(0, delta.start) + delta.text + raw.slice(delta.end), updated);
  const pending = { noteId: id, id: uid(), question: 'Q', answer: 'A' };
  const appended = appendAnswer(updated, pending);
  assert.ok(appended.startsWith(updated)); assert.equal(appendAnswer(appended, pending), appended);
  assert.throws(() => appendAnswer(appended, { ...pending, noteId: uid() }));
  assert.equal(noteInfo(makeNote(uid(), 'thought', '想法')).front.includes('理解程度'), false);
  assert.equal(noteInfo(setProperty(raw, 'wf-id', id)).id, id);
  assert.throws(() => setProperty(raw.replace('不确定', '[1, 2]'), '理解程度', '已理解'));
});

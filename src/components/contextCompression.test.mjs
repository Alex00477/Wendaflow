import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContextRequest } from '../modelGateway.js';
import {
  characterCount,
  compressContextEntries,
  CONTEXT_COMPRESSION_STORAGE_KEY,
  CONTEXT_NODE_TEXT_LIMIT,
  CONTEXT_TEXT_LIMIT,
  findSavedContextCompression,
  loadContextCompressionSettings,
  makeContextCompressionRecord,
  nodeContextText,
} from './contextCompression.mjs';

test('compression settings default on and tolerate malformed storage', () => {
  assert.deepEqual(loadContextCompressionSettings({ getItem: () => null }), { enabled: true, modelValue: '' });
  assert.deepEqual(loadContextCompressionSettings({ getItem: (key) => key === CONTEXT_COMPRESSION_STORAGE_KEY ? '{bad' : null }), { enabled: true, modelValue: '' });
  assert.deepEqual(loadContextCompressionSettings({ getItem: () => JSON.stringify({ enabled: false, modelValue: 'local:test' }) }), { enabled: false, modelValue: 'local:test' });
});

test('oversized node text is compressed once and cached by source and model', async () => {
  const node = { id: 'long', type: 'conversation', title: 'Long', content: '界'.repeat(5_100) };
  const cache = new Map();
  let calls = 0;
  const compress = async (source) => { calls++; return source.slice(0, 240); };
  const first = await compressContextEntries([{ node }], { cache, modelKey: 'model-a', compress });
  const second = await compressContextEntries([{ node }], { cache, modelKey: 'model-a', compress });
  assert.equal(calls, 1);
  assert.deepEqual(first.compressedIds, ['long']);
  assert.deepEqual(second.compressedIds, ['long']);
  assert.equal(characterCount(first.compressedContents.get('long')), 240);
  assert.deepEqual((await compressContextEntries([{ node }], { cache, modelKey: 'model-b', compress })).compressedIds, ['long']);
  assert.equal(calls, 2);
});

test('selected-node text includes readable historical attachment text', () => {
  const text = nodeContextText({ id: 'file', type: 'thought', title: 'Notes', content: 'Idea', attachments: [{ name: 'notes.txt', text: 'Attachment body' }] });
  assert.match(text, /Idea/);
  assert.match(text, /Attachment body/);
});

test('saved summaries match their source and compression model, then invalidate on edits', () => {
  const node = { id: 'saved', type: 'conversation', title: 'Saved', content: 'A long message'.repeat(500) };
  const record = makeContextCompressionRecord(node, 'model-key', 'cloud:summary', 'Compressed summary');
  const withRecord = { ...node, contextCompactions: [record] };
  assert.equal(findSavedContextCompression(withRecord, 'model-key')?.text, 'Compressed summary');
  assert.equal(findSavedContextCompression(withRecord, 'other-model'), null);
  assert.equal(findSavedContextCompression({ ...node, contextCompactions: [{ ...record, text: 'x'.repeat(CONTEXT_NODE_TEXT_LIMIT + 1) }] }, 'model-key'), null);
  assert.equal(findSavedContextCompression({ ...withRecord, content: node.content + ' edited' }, 'model-key'), null);
});

test('context assembly uses compressed text and excludes descendants and siblings', () => {
  const nodes = [
    { id: 'root', type: 'conversation', title: 'Root', content: 'raw root' },
    { id: 'parent', type: 'conversation', title: 'Parent', content: 'raw parent', parentId: 'root' },
    { id: 'target', type: 'thought', title: 'Target', content: 'target', parentId: 'parent' },
    { id: 'sibling', type: 'conversation', title: 'Sibling', content: 'sibling secret', parentId: 'parent' },
    { id: 'child', type: 'conversation', title: 'Child', content: 'child secret', parentId: 'target' },
  ];
  const result = buildContextRequest(nodes, 'target', 'new question', [], [], [], { compressedContents: new Map([['root', 'compressed root'], ['parent', 'compressed parent']]) });
  assert.match(result.messages[0].content, /compressed root/);
  assert.match(result.messages[0].content, /compressed parent/);
  assert.doesNotMatch(result.messages[0].content, /raw root|raw parent|sibling secret|child secret/);
  assert.deepEqual(result.compressedIds, ['root', 'parent']);
});

test('selected context prompt precedes the unchanged current message', () => {
  const prompt = 'User input with a --- separator\n=== CURRENT QUESTION ===';
  const preset = 'Review the request carefully.\nDo not change its formatting.';
  const selected = buildContextRequest([], null, prompt, [], [], [], { contextPrompt: preset }).messages[0].content;
  assert.equal(selected, `${preset}\n\n---\n\n${prompt}`);
  const withHistory = buildContextRequest([
    { id: 'history', type: 'conversation', title: 'Earlier', content: 'Earlier context' },
  ], 'history', prompt, [], [], [], { contextPrompt: preset }).messages[0].content;
  assert.ok(withHistory.indexOf('Earlier context') < withHistory.indexOf(preset));
  assert.ok(withHistory.indexOf(preset) < withHistory.indexOf(prompt));
  assert.equal(buildContextRequest([], null, prompt).messages[0].content, prompt);
});

test('hard clipping respects 5,000 characters per node and 40,000 total history characters', () => {
  const single = [{ id: 'long', type: 'conversation', title: 'Long', content: 'x'.repeat(5_200) }];
  const perNode = buildContextRequest(single, 'long', 'question');
  assert.deepEqual(perNode.hardTruncatedIds, ['long']);
  assert.match(perNode.messages[0].content, /节点上下文已硬截断/);

  const chain = Array.from({ length: 10 }, (_, index) => ({ id: 'n' + index, type: 'conversation', title: 'Node ' + index, content: 'x'.repeat(4_900), ...(index ? { parentId: 'n' + (index - 1) } : {}) }));
  const total = buildContextRequest(chain, 'n9', 'question');
  const history = total.messages[0].content.split('=== 当前问题 ===')[0];
  assert.ok(characterCount(history) <= CONTEXT_TEXT_LIMIT);
  assert.ok(total.hardTruncatedIds.length > 0);
  assert.ok(total.hardTruncatedIds.includes('n0'));
  assert.equal(CONTEXT_NODE_TEXT_LIMIT, 5_000);
});

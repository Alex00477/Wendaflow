import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CONTEXT_PROMPTS_STORAGE_KEY,
  DEFAULT_CONTEXT_PROMPTS,
  loadContextPrompts,
  normalizeContextPrompts,
  snapshotContextPrompt,
  snapshotContextPrompts,
} from './contextPrompts.mjs';

test('prompt defaults are returned without replacing saved user configuration', () => {
  const emptyStorage = { getItem: () => null };
  assert.deepEqual(loadContextPrompts(emptyStorage), DEFAULT_CONTEXT_PROMPTS.map((prompt) => ({ ...prompt })));

  const saved = [{ id: 'mine', name: 'My prompt', content: 'Keep my wording' }];
  const storage = { getItem: (key) => key === CONTEXT_PROMPTS_STORAGE_KEY ? JSON.stringify(saved) : null };
  assert.deepEqual(loadContextPrompts(storage), saved);
  assert.deepEqual(saved, [{ id: 'mine', name: 'My prompt', content: 'Keep my wording' }]);
});

test('prompt IDs are made unique while names and content remain editable text', () => {
  const source = [
    { id: 'same', name: 'Duplicate name', content: '---\nuser text' },
    { id: 'same', name: 'Duplicate name', content: '=== current question ===' },
  ];
  const normalized = normalizeContextPrompts(source);
  assert.deepEqual(normalized.map((prompt) => prompt.id), ['same', 'same-2']);
  assert.deepEqual(normalized.map((prompt) => prompt.name), ['Duplicate name', 'Duplicate name']);
  assert.deepEqual(normalized.map((prompt) => prompt.content), ['---\nuser text', '=== current question ===']);
  assert.deepEqual(source[1], { id: 'same', name: 'Duplicate name', content: '=== current question ===' });
  assert.deepEqual(snapshotContextPrompt(normalized, 'same-2'), normalized[1]);
  assert.equal(snapshotContextPrompt(normalized, ''), null);
});

test('malformed storage falls back to the defaults', () => {
  assert.deepEqual(loadContextPrompts({ getItem: () => '{bad json' }), DEFAULT_CONTEXT_PROMPTS.map((prompt) => ({ ...prompt })));
});

test('selected context presets reach single and parallel send assembly', () => {
  const main = fs.readFileSync(new URL('../main.jsx', import.meta.url), 'utf8');

  assert.match(main, /const contextPromptPreset = creationType === 'conversation' \? snapshotContextPrompt\(contextPrompts, selectedContextPromptId\) : null;/);
  assert.match(main, /const createdWithPrompt = created\.map\(\(node\) => \(\{ \.\.\.node, contextPromptPreset \}\)\);/);
  assert.match(main, /node\.contextPromptPreset\)\);/);
  assert.match(main, /contextPromptPreset,\s*\n\s*\};/);
  assert.match(main, /next\.contextPromptPreset\);/);
});

test('nested prompt groups flatten in configured order and selections persist', () => {
  const nested = normalizeContextPrompts([{ id: 'g', type: 'group', name: 'Group', children: [{ id: 'p1', name: 'First', content: 'one' }, { id: 'sub', type: 'group', name: 'Sub', children: [{ id: 'p2', name: 'Second', content: 'two' }] }] }]);
  assert.deepEqual(snapshotContextPrompts(nested, ['p2', 'p1']).map((item) => item.content), ['one', 'two']);
});

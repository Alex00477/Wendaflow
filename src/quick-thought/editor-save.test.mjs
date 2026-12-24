import test from 'node:test';
import assert from 'node:assert/strict';
import { handleIdeaSaveShortcut, ideaSaveStatus } from './editor-save.mjs';

test('Ctrl+S prevents the browser default and invokes the local save once', () => {
  let prevented = false;
  let stopped = false;
  let saves = 0;
  const handled = handleIdeaSaveShortcut({
    ctrlKey: true,
    metaKey: false,
    key: 's',
    preventDefault: () => { prevented = true; },
    stopPropagation: () => { stopped = true; },
  }, () => { saves += 1; }, 'idle');
  assert.equal(handled, true);
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(saves, 1);
});

test('Cmd+S is handled without starting a duplicate save while one is in progress', () => {
  let saves = 0;
  const handled = handleIdeaSaveShortcut({
    ctrlKey: false,
    metaKey: true,
    key: 's',
    preventDefault() {},
    stopPropagation() {},
  }, () => { saves += 1; }, 'saving');
  assert.equal(handled, true);
  assert.equal(saves, 0);
  assert.equal(handleIdeaSaveShortcut({ctrlKey:false,metaKey:false,key:'s'},()=>{}),false);
});

test('idea editor status distinguishes unsaved edits and local save outcomes', () => {
  const node = { title: 'Draft', content: 'Draft' };
  assert.equal(ideaSaveStatus('Changed', node, 'saved'), 'unsaved');
  assert.equal(ideaSaveStatus('Draft', node, 'saving'), 'saving');
  assert.equal(ideaSaveStatus('Draft', node, 'failed'), 'failed');
  assert.equal(ideaSaveStatus('Draft', node, 'saved'), 'saved');
});

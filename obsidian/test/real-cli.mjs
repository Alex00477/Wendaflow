// Explicit opt-in. Sends small synthetic, tool-free prompts to the locally
// selected CLI, and reports booleans/counts only, never provider data or IDs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DesktopService, effortFor } from '../src/service.mjs';
import { connectCodex } from '../../src/agents/codex-session.mjs';

const calls = [], notices = [];
const service = new DesktopService({}, async (...args) => {
  const rpc = await connectCodex(...args);
  return { ...rpc, async call(method, params, timeout) {
    const record = { method, params };
    calls.push(record);
    try {
      const result = await rpc.call(method, params, timeout);
      if (method === 'thread/start' || method === 'thread/fork') console.log(method,
        { modelMatched: result.model === params.model, effort: result.reasoningEffort, sandbox: result.sandbox?.type,
          reviewer: result.approvalsReviewer, history: result.thread.turns?.length, loadedInstructions: result.instructionSources?.length });
      return result;
    } catch (error) { console.log('rpc failed', method, String(error.message).slice(0, 180)); throw error; }
  } };
});
const marker = 'WF' + randomUUID().slice(0, 8), edited = 'LOCAL_ONLY_' + randomUUID();
let model;
async function turn(text, base, selection = model) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 100000);
  try {
    const result = await service.run({ id: randomUUID(), text, base, model: selection.value,
      effort: effortFor(selection, { [selection.value]: 'low' }), workspace: '', tools: false }, {
      emit: message => notices.push(message.type), approve: async () => false, signal: controller.signal });
    const request = calls.findLast(c => c.method === 'turn/start' && c.params.threadId === result.head.threadId).params;
    assert.deepEqual(request.input, [{ type: 'text', text }]);
    assert.equal(request.model, selection.value);
    assert.equal(request.effort, result.effort);
    assert.equal(request.cwd, service.scratch);
    assert.equal(request.sandboxPolicy.type, 'readOnly');
    assert.deepEqual(request.environments, []);
    return result;
  } finally { clearTimeout(timeout); }
}
try {
  await Promise.all([service.ensure(), service.ensure()]);
  model = service.models.find(m => m.value === process.env.WF_TEST_MODEL) || service.models.find(m => m.isDefault) || service.models[0];
  console.log('catalog', service.models.length, 'qualified', service.models.filter(m => m.value.includes('/')).length);
  if (process.argv.includes('--send')) {
    const root = await turn('Store the marker ' + marker + ' in this conversation. Reply with only that marker. No tools.');
    assert.ok(root.text.includes(marker), 'root marker');
    // An editable note changes after creation. Neither the body nor this value is an input parameter.
    const syntheticNote = '## My edits\n' + edited;
    const a = await turn('Repeat the original marker followed by the word ALPHA. No tools.', { ...root.head });
    const b = await turn('Repeat the original marker and then the word BETA only. No tools.', { ...root.head });
    assert.ok(a.text.includes(marker) && b.text.includes(marker), 'inherited marker');
    assert.equal(new Set([root, a, b].map(r => r.head.threadId)).size, 3);
    assert.equal(calls.filter(c => c.method === 'thread/fork' && c.params.lastTurnId === root.head.turnId && c.params.threadId === root.head.threadId).length, 2);
    assert.ok(!JSON.stringify(calls).includes(syntheticNote.split('\n')[1]));
    const previous = await service.readTurn(root.head);
    assert.equal(previous.status, 'completed');
    assert.ok(!JSON.stringify(await service.readTurn(b.head)).includes('ALPHA'));
    assert.ok(notices.includes('delta'));
    console.log('PASS independent forks, exact inputs, no note edits, streams', { deltas: notices.filter(n => n === 'delta').length });
  }
} finally { service.close(); }

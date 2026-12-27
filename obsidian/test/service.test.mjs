import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { realpath } from 'node:fs/promises';
import { lab } from './lab.mjs';
import { DesktopService, effortFor, workspaceContainsVault, diagnostic } from '../src/service.mjs';
import { Questions } from '../src/questions.mjs';
import { uid } from '../src/document.mjs';
import { marker, noteInfo } from '../src/markdown.mjs';

const model = 'ccs-test/Model.X';
const catalog = [{ model, supportedReasoningEfforts: ['medium', 'ultra'], defaultReasoningEffort: 'medium' },
  { model: 'other', supportedReasoningEfforts: ['low'], defaultReasoningEffort: 'low' }];
function fakeAppServer(t) {
  const calls = [], history = new Map(), pending = new Map(), decisions = [];
  let runs = 0, closes = 0, receiver;
  const service = new DesktopService({}, async (_cwd, deliver, signal) => {
    runs++; receiver = deliver;
    return { close() { closes++; deliver({ method: 'disconnect' }); },
      async call(method, params) {
        calls.push({ method, params });
        if (method === 'account/read') return { account: { type: 'test' } };
        if (method === 'config/read') return { config: { mcp_servers: { lab: { enabled: true, args: ['do-not-forward'] } } } };
        if (method === 'mcpServerStatus/list') return { data: [{ runtimeStatus: 'disabled', tools: {} }] };
        if (method === 'model/list') return { data: catalog };
        if (method === 'thread/read') return { thread: history.get(params.threadId) };
        if (method === 'thread/start' || method === 'thread/fork') {
          const parent = history.get(params.threadId);
          const thread = { id: uid(), turns: parent?.turns.slice(0, parent.turns.findIndex(t => t.id === params.lastTurnId) + 1) || [] };
          history.set(thread.id, thread);
          return { thread, cwd: params.cwd, model: params.model, approvalPolicy: params.approvalPolicy, approvalsReviewer: params.approvalsReviewer,
            sandbox: { type: 'readOnly', networkAccess: false }, reasoningEffort: params.config.model_reasoning_effort };
        }
        if (method === 'turn/start') {
          const turn = { id: uid(), status: 'inProgress' }, threadId = params.threadId;
          const info = { threadId, turnId: turn.id };
          deliver({ method: 'turn/started', params: { threadId, turn } });
          pending.set(params.input[0].text, { info, deliver, finish(answer) {
            deliver({ method: 'item/agentMessage/delta', params: { ...info, itemId: 'm', delta: answer } });
            turn.status = 'completed'; turn.items = [{ type: 'agentMessage', id: 'm', text: answer }];
            history.get(threadId).turns.push(turn);
            deliver({ method: 'turn/completed', params: { threadId, turn } });
          } });
          return { turn };
        }
        return {};
      },
    };
  });
  t.after(() => service.close());
  const wait = async text => {
    for (let i = 0; i < 300 && !pending.has(text); i++) await delay(5);
    assert.ok(pending.has(text), 'expected a CLI turn');
    return pending.get(text);
  };
  const approve = async (text, patch = {}) => {
    const { info, deliver } = await wait(text);
    return new Promise(resolve => deliver({ method: 'item/commandExecution/requestApproval', id: uid(),
      params: { ...info, command: 'show data', ...patch } }, result => { decisions.push(result); resolve(result); }));
  };
  return { service, calls, history, wait, approve, runs: () => runs, closes: () => closes,
    disconnect: () => receiver({ method: 'disconnect' }) };
}

async function setup(t) {
  const data = await lab(t);
  const rpc = fakeAppServer(t);
  const approvals = [];
  const questions = new Questions(data.hub, rpc.service, async (detail, signal, node) => {
    approvals.push(node.id); return detail.command !== 'never' && !signal.aborted;
  });
  const send = (node, text, opts) => questions.send(data.board, node, { text, model, effort: 'ultra', ...opts });
  return { ...data, ...rpc, questions, send, approvals };
}

test('A05/A06 exact base, no note data, concurrent siblings in one app-server, model change', async t => {
  const { board, vault, service, questions, calls, wait, send, runs, notes } = await setup(t);
  const parent = await board.create({});
  const first = send(parent, 'initial');
  (await wait('initial')).finish('root marker'); await first;
  const head = board.card(parent.id).head;
  const a = await board.create({ parentId: parent.id, kind: 'branch' });
  const b = await board.create({ parentId: parent.id, kind: 'continue' });
  const file = vault.getFileByPath(parent.path); file.raw += 'private edit'; await notes.refresh(file);
  const one = send(a, 'question A');
  const two = send(b, 'question B', { model: 'other', effort: 'low' });
  const [qa, qb] = await Promise.all([wait('question A'), wait('question B')]);
  qb.finish('answer B'); qa.finish('answer A'); await Promise.all([one, two]);
  assert.equal(questions.info(board, parent).canSend, false);
  await assert.rejects(send(parent, 'again'));
  assert.equal(service.routes.size, 0); assert.equal(runs(), 1);
  assert.equal(calls.filter(c => c.method === 'thread/fork' && c.params.threadId === head.threadId && c.params.lastTurnId === head.turnId).length, 2);
  assert.doesNotMatch(JSON.stringify(calls), /private edit|root marker|answer A/);
  const actual = calls.filter(c => c.method === 'turn/start');
  assert.deepEqual(actual.map(c => c.params.input[0].text).sort(), ['initial', 'question A', 'question B']);
  assert.deepEqual(actual.map(c => c.params.model).sort(), [model, model, 'other']);
  assert.match(vault.getFileByPath(a.path).raw, /answer A/); assert.doesNotMatch(vault.getFileByPath(a.path).raw, /answer B/);
  assert.notEqual(board.card(a.id).head.threadId, board.card(b.id).head.threadId);
});

test('A07 generating while editing and moving, failed save retried without another model request', async t => {
  const { questions, board, vault, notes, calls, wait, send } = await setup(t);
  const n = await board.create({});
  const request = send(n, 'new question');
  const run = await wait('new question');
  const file = vault.getFileByPath(n.path);
  file.raw += '[[manual]] ![[a.png]]';
  vault.move(file, 'Moved.md'); notes.forget(n.path); await notes.refresh(file); board.syncPaths();
  vault.failed.add(file.path); run.finish('final answer');
  await assert.rejects(request, /未保存/);
  const state = questions.info(board, n);
  assert.equal(state.phase, 'pending'); assert.equal(state.canSend, false);
  vault.failed.clear(); await questions.persist(board, n); await questions.persist(board, n);
  assert.equal(board.card(n.id).phase, 'saved'); assert.ok(file.raw.includes(marker(state.pending.id)));
  assert.equal(file.raw.split('final answer').length, 2); assert.match(file.raw, /manual/);
  assert.equal(calls.filter(c => c.method === 'turn/start').length, 1);
});

test('A07 a divergent disk copy blocks editor writes and a resolved retry only persists once', async t => {
  const { questions, board, vault, notes, leaves, wait, send, calls } = await setup(t);
  const node = await board.create({ content: '[[保留]] ![[图.png]]' });
  const file = vault.getFileByPath(node.path);
  const request = send(node, 'test question');
  const turn = await wait('test question');
  let live = file.raw + 'local edit', writes = 0;
  const view = { file, getMode: () => 'source', get data() { return live; },
    editor: { getValue: () => live, offsetToPos: pos => pos,
      replaceRange(text, from, to) { live = live.slice(0, from) + text + live.slice(to); } },
    save() { writes++; file.raw = live; } };
  leaves.push({ view });
  notes.put(file, live, false);
  const external = file.raw + 'external edit';
  file.raw = external;
  turn.finish('completed answer');
  await assert.rejects(request, /未保存/);
  assert.equal(file.raw, external); assert.equal(writes, 0);
  assert.equal(questions.info(board, node).phase, 'pending');
  assert.equal(questions.info(board, node).canSend, false);
  assert.doesNotMatch(live, /completed answer/);
  await assert.rejects(questions.persist(board, node), /未保存/);
  assert.equal(file.raw, external); assert.equal(writes, 0);
  // The user resolves the conflict, then continues typing before the next autosave.
  live = file.raw = external + '\nlocal edit';
  notes.rememberDisk(file, file.raw);
  live += '\nnew unsaved edit'; notes.put(file, live, false);
  await Promise.all([questions.persist(board, node), questions.persist(board, node)]);
  await questions.persist(board, node);
  assert.equal(writes, 1);
  assert.ok(file.raw.startsWith(external + '\nlocal edit\nnew unsaved edit'));
  assert.equal(file.raw.match(/completed answer/g).length, 1);
  assert.equal(questions.info(board, node).phase, 'saved');
  assert.equal(calls.filter(c => c.method === 'turn/start').length, 1);
});

test('A07 deleted notes are not recreated, partial journal recovery remains independent of the CLI', async t => {
  const { questions, board, vault, notes, wait, send } = await setup(t);
  const n = await board.create({}); const request = send(n, 'delete'); const run = await wait('delete');
  await vault.trash(vault.getFileByPath(n.path), false); notes.forget(n.path); run.finish('recoverable');
  await assert.rejects(request, /未保存/); assert.equal(vault.getFileByPath(n.path), null);
  const recovered = await vault.create('replacement.md', '# mine');
  await notes.reconnect(n, recovered.path);
  await questions.persist(board, n);
  assert.match(recovered.raw, /recoverable/); assert.equal(noteInfo(recovered.raw).id, n.noteId);
});

test('A07 cancellation alone permits same-card retry and does not terminate another view', async t => {
  const { questions, board, calls, wait, send } = await setup(t);
  const n = await board.create({}), other = await board.create({});
  const a = send(n, 'cancel me'), b = send(other, 'other');
  await wait('cancel me'); const run = await wait('other');
  questions.cancel(board, n); await assert.rejects(a, /取消/);
  run.finish('unaffected'); await b;
  assert.equal(board.card(n.id).draft, 'cancel me'); assert.equal(questions.info(board, n).canSend, true);
  const next = send(n, 'retry'); (await wait('retry')).finish('once'); await next;
  assert.equal(calls.filter(c => c.method === 'turn/interrupt').length, 1);
});

test('A11 model identity, compatible effort, opt-in tools and one-time approvals are scoped by turn', async t => {
  const { board, dir, wait, send, calls, approve, approvals, service } = await setup(t);
  const n = await board.create({}), off = await board.create({});
  const run = send(n, 'tools allowed', { tools: true, workspace: dir });
  const noTools = send(off, 'tools off');
  const [a, b] = await Promise.all([wait('tools allowed'), wait('tools off')]);
  assert.deepEqual(await approve('tools allowed', { turnId: 'not-mine' }), null);
  assert.deepEqual(await approve('tools allowed', { additionalPermissions: {} }), { decision: 'decline' });
  assert.deepEqual(await approve('tools off'), { decision: 'decline' });
  assert.deepEqual(await approve('tools allowed'), { decision: 'accept' });
  assert.deepEqual(approvals, [n.id]);
  const sent = calls.find(c => c.method === 'turn/start' && c.params.threadId === a.info.threadId).params;
  const args = calls.find(c => c.method === 'turn/start' && c.params.threadId === b.info.threadId).params;
  assert.equal(sent.model, model); assert.equal(sent.effort, 'ultra'); assert.equal(sent.cwd, await realpath(dir));
  assert.equal(args.cwd, service.scratch); assert.deepEqual(args.environments, []);
  assert.equal(sent.approvalPolicy, 'on-request'); assert.equal(sent.sandboxPolicy.type, 'readOnly');
  assert.equal(effortFor(service.models[0], { [model]: 'max' }), 'medium');
  assert.equal(workspaceContainsVault(dir, dir), true);
  a.finish('allowed'); b.finish('not allowed'); await Promise.all([run, noTools]);
});

test('A12 single-flight health, disconnect then manual reconnect, unavailable CLI still permits editing', async t => {
  const { service, disconnect, runs, board } = await setup(t);
  await Promise.all([service.ensure(), service.ensure(), service.ensure()]);
  assert.equal(runs(), 1); disconnect(); assert.equal(service.phase, 'offline');
  await service.reconnect(); assert.equal(runs(), 2);
  service.close(); await assert.rejects(service.ensure());
  const missing = new DesktopService({ cli: 'missing' });
  await assert.rejects(missing.ensure()); assert.equal(missing.phase, 'offline'); missing.close();
  const n = await board.create({}); await board.setState(n.id, '已理解');
  assert.doesNotMatch(diagnostic(Error('login token raw-value')), /raw-value/);
});


test('A07 reported turn failure permits retry, a disconnected turn requires explicit recovery', async t => {
  const { board, send, wait, questions, history, calls, disconnect } = await setup(t);
  const node = await board.create({});
  const failed = send(node, 'unsupported');
  const first = await wait('unsupported');
  first.deliver({ method: 'turn/completed', params: { ...first.info, turn: { id: first.info.turnId, status: 'failed',
    error: { codexErrorInfo: 'modelNotFound', message: 'private value omitted' } } } });
  await assert.rejects(failed, /不支持所选模型/);
  assert.equal(questions.info(board, node).phase, 'failed');
  assert.ok(questions.info(board, node).canSend);
  assert.doesNotMatch(JSON.stringify(board.card(node.id)), /private value/);
  const pending = send(node, 'drop connection');
  const second = await wait('drop connection');
  history.get(second.info.threadId).turns.push({ id: second.info.turnId, status: 'completed', items: [{ type: 'agentMessage', text: 'result' }] });
  disconnect(); await assert.rejects(pending, /断开/);
  assert.equal(questions.info(board, node).phase, 'interrupted');
  assert.equal(questions.info(board, node).canSend, false);
  await assert.rejects(questions.allowRetry(board, node), /已有完整结果/);
  await questions.recover(board, node);
  assert.equal(board.card(node.id).phase, 'saved');
  assert.equal(calls.filter(c => c.method === 'turn/start').length, 2);
});

test('A07 unload interrupts a live request without granting an implicit resend', async t => {
  const { board, send, wait, questions } = await setup(t);
  const node = await board.create({});
  const pending = send(node, 'unload'); await wait('unload');
  questions.close(); await assert.rejects(pending);
  const state = questions.info(board, node);
  assert.equal(state.phase, 'interrupted'); assert.equal(state.canSend, false);
  assert.ok(state.card.inflight.turnId); assert.equal(state.card.draft, 'unload');
});


test('A11 deny configured external tools before a prompt, even for an explicitly allowed local shell', async t => {
  const { board, service, send, calls, questions } = await setup(t);
  await service.ensure();
  const call = service.rpc.call;
  service.rpc.call = async (method, params) => {
    if (method === 'mcpServerStatus/list') return params.cursor ? { data: [{ runtimeStatus: 'connected', tools: { read: {} } }] } :
      { data: [{ runtimeStatus: 'disabled', tools: {} }], nextCursor: 'two' };
    return call(method, params);
  };
  const node = await board.create({});
  await assert.rejects(send(node, 'must not leave', { tools: true }), /外部工具/);
  assert.equal(questions.info(board, node).phase, 'failed');
  assert.equal(calls.filter(c => c.method === 'turn/start').length, 0);
  const { params } = calls.find(c => c.method === 'thread/start');
  assert.deepEqual(params.config.mcp_servers, { lab: { enabled: false } });
  assert.equal(params.config['features.shell_tool'], true);
  assert.equal(params.config['features.browser_use'], false);
  assert.equal(params.config['features.computer_use'], false);
  assert.equal(params.config.project_doc_max_bytes, 0);
  assert.doesNotMatch(JSON.stringify(calls), /must not leave|do-not-forward/);
});

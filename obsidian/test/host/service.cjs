// Real CLI, no model requests. Reuse only the synthetic opt-in test's saved
// checkpoints to verify recovery without replaying a paid turn.
const board = await hub.create('服务验证');
await plugin.openBoard(board.file);
await Promise.all([service.ensure(), service.ensure()]);
const first = service.child, modelCount = service.models.length;
const qualified = service.models.filter(m => m.value.includes('/')).length;
assert.ok(first && modelCount && service.phase === 'ready');
const second = await hub.create('第二实例');
const secondView = await plugin.openBoard(second.file);
assert.equal(first, service.child);
secondView.leaf.detach();
const view = await plugin.openBoard(board.file);
assert.equal(first, service.child);
const commands = () => Object.keys(app.commands.commands).filter(k => k.startsWith('wendaflow:')).sort();
const before = commands();
assert.equal(before.length, 6);
step('two boards share a private child, model count ' + modelCount);
// Use real native startup for two model IDs and workspaces. Stop immediately
// before turn/start. The host's RPC trace never records credentials or text.
const startup = service.rpc.call, checks = [];
const models = [service.models.find(m => m.isDefault) || service.models[0], service.models.find(m => m.value.includes('/'))].filter(Boolean);
const folder = path.join(root, 'optional-workspace');
fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'AGENTS.md'), 'Synthetic instruction. Must not load.');
service.rpc.call = async (method, params, ...args) => {
  if (method === 'turn/start') throw Error('unexpected model request');
  const res = await startup(method, method === 'thread/start' ? { ...params, ephemeral: true } : params, ...args);
  if (method === 'thread/start') {
    assert.equal(res.model, params.model);
    assert.equal(res.reasoningEffort, params.config.model_reasoning_effort);
    assert.equal(res.sandbox.type, 'readOnly'); assert.ok(!res.sandbox.networkAccess);
    assert.equal(res.instructionSources?.length, 0);
    checks.push({ qualified: params.model.includes('/'), effort: res.reasoningEffort, tools: params.config['features.shell_tool'] });
  }
  if (method === 'mcpServerStatus/list') assert.ok(res.data.every(i => i.runtimeStatus === 'disabled' && !Object.keys(i.tools).length));
  return res;
};
{
  // Exercise real composer controls without authorising a provider turn.
  await wait(() => view.contentEl.querySelector('.wendaflow-empty'), 'blank service view');
  click(view.contentEl, '新建第一个问题');
  await wait(() => currentModal()?.querySelector('.wendaflow-composer'), 'composer');
  const form = currentModal().querySelector('form');
  const [choice, effort] = form.querySelectorAll('select');
  const folderInput = form.querySelector('[placeholder*="空目录"]');
  assert.equal(folderInput.value, '');
  assert.equal(form.querySelector('input[type=checkbox]').checked, false);
  for (const item of models) {
    changeInput(choice, item.value);
    await wait(() => choice.value === item.value && item.supportedReasoningEfforts.every(level =>
      [...effort.options].some(o => o.value === level)), 'model and compatible effort options');
    if (item.supportedReasoningEfforts.length) {
      const level = item.supportedReasoningEfforts.at(-1);
      changeInput(effort, level); await pause(60); assert.equal(effort.value, level);
    }
  }
  changeInput(folderInput, folder); await pause(60); assert.equal(folderInput.value, folder);
  click(form, '清空'); await pause(60); assert.equal(folderInput.value, '');
  changeInput(folderInput, root); changeInput(form.querySelector('textarea'), 'Never send');
  await pause(80); click(form, '创建并发送');
  await wait(() => currentModal()?.textContent.includes('工作区与笔记库重叠'), 'vault overlap warning');
  await modalButton('取消'); await wait(() => currentModal()?.contains(form), 'composer retained');
  click(form, '取消'); await wait(() => !currentModal(), 'composer cancelled');
  assert.equal(board.doc.nodes.length, 0);
  const node = await board.create({ title: '审批演练' });
  const controller = new AbortController();
  const approve = () => plugin.questions.approve({ kind: 'command', detail: 'synthetic · no execution', cwd: folder }, controller.signal, node);
  const rejected = approve(); await modalButton('拒绝'); assert.equal(await rejected, false);
  const allowed = approve(); await modalButton('仅允许这次'); assert.equal(await allowed, true);
  const aborted = approve(); await wait(() => currentModal()?.textContent.includes('一次性工具审批'), 'approval again');
  controller.abort(); assert.equal(await aborted, false);
  assert.equal(checks.length, 0);
  result.controls = { workspaceCleared: true, vaultWarningCancelled: true, modelChoices: models.length, simulatedApprovalDecisions: [false, true, false] };
  step('model picker, work directory, overlap cancellation and one-time approval dialogs');
}
for (const [idx, model] of models.entries()) {
  const controller = new AbortController(); let checked = false;
  const request = { id: crypto.randomUUID(), text: 'not sent', model: model.value,
    effort: model.defaultReasoningEffort || model.supportedReasoningEfforts[0], tools: !!idx, workspace: idx ? folder : '' };
  await assert.rejects(service.run(request, { signal: controller.signal, approve: async () => false, emit() {},
    verified(session) { assert.equal(session.cwd, request.workspace || service.scratch); checked = true; controller.abort(); } }));
  assert.ok(checked, 'verified before sending');
}
service.rpc.call = startup;
step('native thread policies verified without model calls');
result.threadPolicies = checks;
const liveDir = process.env.WF_COMPLETED_LAB;
if (liveDir) {
  assert.equal(path.dirname(path.resolve(liveDir)), path.dirname(root));
  assert.match(path.basename(liveDir), /^wendaflow-host-[a-zA-Z0-9_-]+$/);
  assert.ok(fs.readFileSync(path.join(liveDir, 'step.txt'), 'utf8').includes('two exact forks'));
  const records = path.join(liveDir, 'home', '.wendaflow-obsidian');
  const ledger = JSON.parse(fs.readFileSync(path.join(records, fs.readdirSync(records)[0], 'sessions-v1.json')));
  const copies = Object.values(ledger.cards).filter(c => c.phase === 'saved');
  assert.equal(copies.length, 3);
  const [parent, a, b] = copies;
  assert.deepEqual(a.base, parent.head); assert.deepEqual(b.base, parent.head);
  assert.equal(new Set(copies.map(c => c.head.threadId)).size, 3);
  // Explicit opt-in. The same normal fork used by the plugin (including
  // returned history) creates two native test threads, never a provider turn.
  if (process.env.WF_VERIFY_FORKS === '1') {
    const forkIds = new Set();
    let modelRequests = 0;
    service.rpc.call = async (method, params, ...args) => {
      if (method === 'turn/start') { modelRequests++; throw Error('unexpected model request'); }
      if (method === 'thread/fork') {
        assert.equal(params.threadId, parent.head.threadId);
        assert.equal(params.lastTurnId, parent.head.turnId);
      }
      return startup(method, params, ...args);
    };
    for (const [idx, base] of [a.base, b.base].entries()) {
      const model = models[idx] || models[0], controller = new AbortController();
      const request = { id: crypto.randomUUID(), base, text: 'not sent', model: model.value,
        effort: model.defaultReasoningEffort || model.supportedReasoningEfforts[0], workspace: idx ? folder : '' };
      await assert.rejects(service.run(request, { signal: controller.signal, approve: async () => false, emit() {}, verified(session) {
        assert.equal(session.model, request.model);
        assert.equal(session.thread.turns.at(-1)?.id, base.turnId);
        assert.notEqual(session.thread.id, base.threadId);
        forkIds.add(session.thread.id); controller.abort();
      } }), () => controller.signal.aborted);
    }
    assert.equal(forkIds.size, 2); assert.equal(modelRequests, 0);
    service.rpc.call = startup;
    result.forkPreflight = { exactForks: forkIds.size, modelRequests };
    step('two verified native forks at the original saved turn without a model call');
  }
  const calls = [], call = service.rpc.call;
  service.rpc.call = (method, ...args) => {
    calls.push(method);
    if (method !== 'thread/read') throw Error('unexpected call during recovery');
    return call(method, ...args);
  };
  const rootTurn = await service.readTurn(parent.head);
  const marker = rootTurn.items.find(i => i.type === 'agentMessage').text.match(/TEST-[a-f0-9]{8}/)?.[0];
  assert.ok(marker);
  const answer = async n => (await service.readTurn(n.head)).items.filter(i => i.type === 'agentMessage').map(i => i.text).join(' ');
  const A = await answer(a), B = await answer(b);
  assert.ok(A.includes(marker) && B.includes(marker));
  assert.ok(A.includes('SiblingA-') && !B.includes('SiblingA-') && !B.includes('EDIT-'));
  const target = await board.create({ title: '恢复测试', content: '现有编辑 [[保留链接]] ![[附件.png]]' });
  const input = rootTurn.items.find(i => i.type === 'userMessage').content.find(i => i.type === 'text').text;
  await plugin.journal.set(board.id, target.id, { phase: 'sending', draft: input, inflight: { id: parent.requestId, ...parent.head } });
  const file = app.vault.getFileByPath(target.path);
  const old = app.vault.process;
  app.vault.process = function(f, fn, ...args) {
    if (f === file) return Promise.reject(Error('simulated save failure'));
    return old.call(this, f, fn, ...args);
  };
  try { await assert.rejects(plugin.questions.recover(board, target), /未保存/); }
  finally { app.vault.process = old; }
  assert.equal(plugin.questions.info(board, target).phase, 'pending');
  assert.equal(calls.length, 4);
  const pane = await notes.open(target);
  await wait(() => pane.view.editor?.getValue().includes('现有编辑'), 'native edit during recovery');
  const ed = pane.view.editor;
  ed.replaceRange('\n保存前的新编辑', ed.offsetToPos(ed.getValue().length));
  await plugin.questions.persist(board, target);
  await plugin.questions.persist(board, target);
  const saved = await app.vault.read(file);
  assert.equal(saved.split('## 回答').length, 2);
  assert.ok(saved.includes(marker) && saved.includes('保存前的新编辑') && saved.includes('[[保留链接]] ![[附件.png]]'));
  assert.equal(calls.length, 4);
  // Present a conflicting external version to the actual host editor. Do not
  // modify the on-disk test note or let the plugin overwrite the editor.
  const beforeConflict = ed.getValue();
  const read = app.vault.read;
  app.vault.read = async function(f, ...args) {
    const raw = await read.call(this, f, ...args);
    return f === file ? raw + '\n外部新版本' : raw;
  };
  try { await assert.rejects(board.setState(target.id, '已理解'), /磁盘和编辑器/); }
  finally { app.vault.read = read; }
  assert.equal(ed.getValue(), beforeConflict);
  assert.equal(await app.vault.read(file), saved);
  assert.equal(calls.length, 4);
  service.rpc.call = call;
  pane.detach();
  step('three real turns verified, saved once in editor after simulated failure with no resend');
  result.recovery = { reads: calls.length, newRequests: 0, nativeEdit: true, once: true, distinctThreads: 3, simulatedConflictBlocked: true };
}
await board.flush();
first.kill();
await wait(() => service.phase === 'ready' && service.child !== first, 'automatic reconnect', 30000);
const secondChild = service.child;
await service.reconnect();
await wait(() => secondChild.exitCode !== null || secondChild.signalCode, 'manual reconnect releases old child');
const finalChild = service.child;
assert.notEqual(finalChild, secondChild);
step('automatic and manual reconnect');
await app.plugins.disablePlugin('wendaflow');
await wait(() => finalChild.exitCode != null || finalChild.signalCode, 'unload releases child');
await wait(() => !commands().length && !plugin.views.size && !plugin.attachments.size, 'unregister resources');
await app.plugins.enablePlugin('wendaflow');
const enabled = app.plugins.getPlugin('wendaflow');
assert.notEqual(enabled, plugin);
assert.deepEqual(commands(), before);
const reopened = await enabled.openBoard(board.file);
await wait(() => reopened.contentEl.querySelector('.wendaflow-stage'), 'remount after re-enable');
await enabled.service.ensure();
const after = enabled.service.child;
await app.plugins.disablePlugin('wendaflow');
await wait(() => after.exitCode !== null || after.signalCode, 'second unload releases child');
step('no duplicate commands, no owned children left');
result.lifecycle = { modelCount, qualified, sharedChild: true, automaticReconnect: true, manualReconnect: true, reenabled: true, commands: before.length, stopped: true };

// Opt-in paid test. Only synthetic material, no user notes or local tools.
const board = await hub.create('原生继承');
const view = await plugin.openBoard(board.file);
const host = view.contentEl;
const marker = 'TEST-' + crypto.randomUUID().slice(0, 8);
const editOnly = 'EDIT-' + crypto.randomUUID().slice(0, 8);
const secret = 'SiblingA-' + crypto.randomUUID().slice(0, 8);
const { questions } = plugin;
await service.ensure();
const model = service.models.find(m => m.isDefault) || service.models[0];
const chosen = { model: model.value, effort: model.supportedReasoningEfforts.includes('low') ? 'low' : model.defaultReasoningEffort };
const actual = service.rpc;
const call = actual.call, requests = [];
let chunks = 0;
// Persist counts, never prompt text, session IDs, tool output or provider errors.
const summary = { starts: 0, forks: 0, streams: 0, errors: 0, completions: 0 };
const connect = service.logicalConnection.bind(service);
service.logicalConnection = (rpc, receive) => connect(rpc, (packet, reply) => {
  if (packet.method === 'error') {
    summary.errors++;
    step('CLI error, retry=' + !!packet.params?.willRetry + ', code=' + typeof packet.params?.error?.codexErrorInfo);
  }
  if (packet.method === 'turn/completed') {
    summary.completions++;
    step('turn completed, status=' + packet.params?.turn?.status);
  }
  if (packet.method === 'item/agentMessage/delta') summary.streams++;
  receive(packet, reply);
});
actual.call = async (method, params, ...other) => {
  if (['thread/fork', 'thread/start', 'turn/start', 'turn/interrupt'].includes(method)) requests.push({ method, params });
  if (method === 'turn/start') step('started turn ' + ++summary.starts);
  if (method === 'thread/fork') step('fork ' + ++summary.forks);
  return call(method, params, ...other);
};
const listen = questions.subscribe(() => {
  if ([...questions.active.values()].some(r => r.text)) chunks++;
});
const firstChild = service.child;
assert.ok(firstChild && firstChild.exitCode == null);
step('real app-server; models=' + service.models.length);
const other = await hub.create('第二画布');
const otherView = await plugin.openBoard(other.file);
assert.equal(service.child, firstChild);
otherView.leaf.detach();
await plugin.openBoard(board.file);
assert.equal(service.child, firstChild);
await wait(() => host.querySelector('.wendaflow-empty'), 'blank stage');
click(host, '新建第一个问题');
await wait(() => currentModal()?.querySelector('textarea'), 'composer opens');
const form = currentModal();
const workspaceField = form.querySelector('input[placeholder*="空目录"]');
changeInput(workspaceField, root); await pause(80); click(form, '清空'); await pause(100);
assert.equal(workspaceField.value, '');
const text = 'Remember this marker ' + marker + ' and respond only with that marker. Do not use any tools.';
changeInput(form.querySelector('textarea'), text);
await pause(160); await picture('composer');
click(form, '创建并发送');
await wait(() => board.doc.nodes.length === 1, 'new direct question');
const parent = board.doc.nodes[0];
await wait(() => ['saved', 'failed', 'interrupted', 'cancelled'].includes(board.card(parent.id)?.phase), 'real answer', 180000);
assert.equal(board.card(parent.id).phase, 'saved', board.card(parent.id).message);
const original = board.card(parent.id).head;
const parentFile = app.vault.getFileByPath(parent.path);
const body = await app.vault.read(parentFile);
assert.equal(body.split('## 回答').length, 2);
assert.ok(body.split('## 回答')[1].includes(marker));
assert.ok(!questions.info(board, parent).canSend);
step('direct root saved');
const a = await board.create({ parentId: parent.id, kind: 'continue', title: '继续甲' });
const b = await board.create({ parentId: parent.id, kind: 'branch', title: '分支乙' });
const leaf = await notes.open(parent);
await wait(() => leaf.view.editor?.getValue().includes(marker), 'parent editor');
leaf.view.editor.replaceRange('\n\n## 我的理解\n' + editOnly, leaf.view.editor.offsetToPos(leaf.view.editor.getValue().length));
await leaf.view.save();
await wait(() => notes.lookup(parent).entry.raw.includes(editOnly), 'personal edit');
assert.deepEqual(board.card(a.id).base, original); assert.deepEqual(board.card(b.id).base, original);
leaf.detach();
await plugin.openBoard(board.file);
const aText = 'Repeat the previous TEST marker and ' + secret + ' only. No tools.';
const bText = 'Repeat only the original TEST marker. No tools.';
const aSend = questions.send(board, a, { text: aText, ...chosen });
aSend.catch(() => {});
await wait(() => requests.some(r => r.method === 'turn/start' && r.params.input[0].text === aText), 'A requested', 30000);
const aFile = app.vault.getFileByPath(a.path);
await app.vault.process(aFile, raw => raw + '\n[[我的链接]] ![[本地附件.png]]\n');
await app.vault.rename(aFile, '移动后的卡.md');
await aSend;
assert.equal(board.card(a.id).phase, 'saved');
step('sibling A saved after move');
const stored = await app.vault.read(aFile);
assert.ok(stored.includes('[[我的链接]]') && stored.includes('![[本地附件.png]]'));
assert.ok(stored.split('## 回答')[1].includes(marker));
assert.ok(stored.split('## 回答')[1].includes(secret));
await board.flush();
await board.detachNodes(new Set([parent.id]), false);
assert.equal(board.node(b.id).parentId, undefined);
assert.ok(app.vault.getFileByPath(parentFile.path));
await board.checkExternal(true);
assert.deepEqual(board.card(b.id).base, original);
await questions.send(board, b, { text: bText, ...chosen });
step('sibling B saved after removing parent and reloading');
const completed = board.card(b.id).head;
assert.notEqual(completed.threadId, board.card(a.id).head.threadId);
const answer = await app.vault.read(app.vault.getFileByPath(b.path));
assert.ok(answer.includes(marker) && !answer.includes(secret) && !answer.includes(editOnly));
const forks = requests.filter(r => r.method === 'thread/fork');
assert.equal(forks.length, 2);
assert.ok(forks.every(r => r.params.threadId === original.threadId && r.params.lastTurnId === original.turnId));
assert.ok(!JSON.stringify(requests).includes(editOnly));
const starts = requests.filter(r => r.method === 'turn/start');
for (const [i, prompt] of [text, aText, bText].entries()) {
  const { params } = starts[i];
  assert.deepEqual(params.input, [{ type: 'text', text: prompt }]);
  assert.equal(params.model, chosen.model); assert.equal(params.effort, chosen.effort);
  assert.equal(params.cwd, service.scratch); assert.deepEqual(params.environments, []);
  assert.equal(params.sandboxPolicy.type, 'readOnly'); assert.equal(params.approvalPolicy, 'on-request');
}
assert.ok(chunks > 0); listen();
step('two exact forks and edited note excluded from network input');
const cancel = await board.create({ title: '取消验证' });
const req = questions.send(board, cancel, { text: 'Write 200 consecutive numbers in plain text. No tools.', ...chosen });
req.catch(() => {});
await wait(() => board.card(cancel.id)?.inflight?.turnId, 'turn id', 30000);
questions.cancel(board, cancel);
await assert.rejects(req);
assert.equal(board.card(cancel.id).phase, 'cancelled');
assert.ok(requests.some(r => r.method === 'turn/interrupt'));
step('turn/interrupt confirmed');
firstChild.kill();
await wait(() => service.phase === 'ready' && service.child !== firstChild, 'bounded automatic reconnect', 35000);
const restarted = service.child;
await app.plugins.disablePlugin('wendaflow');
await wait(() => restarted.exitCode != null || restarted.signalCode, 'owned child stopped');
step('reconnected and unloaded with no child');
Object.assign(result, { catalog: service.models.length, turns: starts.length, forks: forks.length, streamed: chunks > 0,
  qualified: service.models.filter(m => m.value.includes('/')).length, summary, editedNoteExcluded: true, movedFile: true,
  independent: true, rerouted: false, cancellation: true, childCleanup: true });

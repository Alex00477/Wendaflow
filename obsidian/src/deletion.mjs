import { decode, uid } from './document.mjs';
import { noteInfo } from './markdown.mjs';
import { digest } from './local.mjs';
import { editors } from './notes.mjs';

// Inspect both snapshots. An unsaved change in another view must never make a
// file that is still referenced by the saved canvas eligible for trash.
export async function references(hub, excluding, ids) {
  const shared = new Set();
  let incomplete = false;
  for (const file of hub.files()) {
    const inspect = doc => {
      for (const n of doc.nodes) {
        if (file === excluding && ids.has(n.id)) continue;
        if (n.noteId) shared.add(n.noteId);
      }
    };
    const live = hub.loaded.get(file);
    if (live) inspect(live.doc);
    try { inspect(decode(await hub.vault.read(file))); }
    catch { incomplete = true; }
  }
  return { shared, incomplete };
}

async function checkFile(hub, target, refs) {
  if (refs.incomplete) return { reason: '有画布无法核验，保留笔记' };
  if (refs.shared.has(target.noteId)) return { reason: '其他节点或画布仍在使用' };
  const { entry, issue } = await hub.notes.find(target, true);
  if (issue || !entry) return { reason: issue || '笔记缺失' };
  const { file } = entry;
  if (target.path !== file.path) return { reason: '笔记已移动，请重新预览' };
  const raw = await hub.vault.read(file);
  if (noteInfo(raw).id !== target.noteId || hub.vault.getFileByPath(target.path) !== file) return { reason: '笔记身份不符' };
  if (editors(hub.app, file).some(v => v.editor.getValue().replace(/\r\n/g, '\n') !== raw.replace(/\r\n/g, '\n'))) {
    return { reason: '编辑器有未保存修改' };
  }
  const hash = digest(raw);
  if (target.hash && hash !== target.hash) return { reason: '确认后文件已变化' };
  return { file, hash };
}

export async function planDeletion(board, selection = null) {
  board.assertLive();
  await board.flush();
  const hub = board.hub;
  const whole = selection === null;
  const nodes = board.doc.nodes.filter(n => whole || selection.has(n.id));
  const ids = new Set(nodes.map(n => n.id));
  if (!whole && !nodes.length) throw Error('请先选择要移除的卡片。');
  const refs = await references(hub, board.file, ids);
  const targets = new Map();
  for (const n of nodes) if (n.noteId && !targets.has(n.noteId)) {
    const target = { path: n.path, noteId: n.noteId };
    const { reason, hash } = await checkFile(hub, target, refs).catch(() => ({ reason: '文件无法核对' }));
    targets.set(n.noteId, { ...target, hash, reason });
  }
  const names = nodes.map(n => n.label || hub.notes.lookup(n).entry?.title || n.path);
  return { whole, canvas: board.id, name: board.doc.name, path: board.file.path,
    revision: digest(board.raw), ids: [...ids], names, targets: [...targets.values()] };
}

async function updateBatch(journal, id, change) {
  await journal.transact(state => { change(state.batches[id]); });
}

async function processBatch(hub, id) {
  const batch = hub.journal.state.batches[id];
  if (!batch?.detached || !batch.trashNotes) throw Error('没有确认过的可恢复删除范围。');
  for (const [i, target] of batch.targets.entries()) {
    if (!['pending', 'failed'].includes(target.status)) continue;
    let status, reason;
    try {
      const refs = await references(hub, null, new Set());
      const checked = await checkFile(hub, target, refs);
      if (checked.reason) { status = 'skipped'; reason = checked.reason; }
      else {
        if (hub.vault.getFileByPath(target.path) !== checked.file) throw Error('identity changed');
        await hub.vault.trash(checked.file, false);
        if (hub.vault.getFileByPath(target.path) === checked.file) throw Error('not trashed');
        status = 'trashed';
      }
    } catch { status = 'failed'; reason = '回收站或文件暂不可用，未永久删除'; }
    await updateBatch(hub.journal, id, b => { Object.assign(b.targets[i], { status, reason }); });
  }
  return hub.journal.state.batches[id];
}

export function retryBatch(hub, id) { return hub.structure.run(() => processBatch(hub, id)); }

export function deleteConfirmed(board, plan, trashNotes = false) {
  const hub = board.hub;
  return hub.structure.run(async () => {
    board.assertLive();
    await board.flush();
    const file = board.file;
    if (board.id !== plan.canvas || file.path !== plan.path || digest(board.raw) !== plan.revision ||
        digest(await hub.vault.read(file)) !== plan.revision) throw Error('画布已变化，请重新预览删除范围。');
    const id = uid(), ids = new Set(plan.ids);
    const batch = { ...plan, id, trashNotes: trashNotes === true, detached: false, created: Date.now(),
      targets: plan.targets.map(t => ({ ...t, status: !trashNotes ? 'kept' : t.reason ? 'skipped' : 'pending' })) };
    await hub.journal.transact(state => { state.batches[id] = batch; });
    if (board.dirty || hub.vault.getFileByPath(file.path) !== file || digest(await hub.vault.read(file)) !== plan.revision) {
      throw Error('删除前检测到画布变化，未执行删除。');
    }
    if (plan.whole) {
      try { await hub.vault.trash(file, false); }
      catch { throw Error('回收站不可用，已停止删除画布和笔记。'); }
      if (hub.vault.getFileByPath(plan.path) === file) throw Error('画布仍在原位，未回收笔记。');
      hub.removed(file);
    } else await board.detachNodes(ids, trashNotes);
    await updateBatch(hub.journal, id, b => { b.detached = true; });
    return trashNotes ? processBatch(hub, id) : hub.journal.state.batches[id];
  });
}

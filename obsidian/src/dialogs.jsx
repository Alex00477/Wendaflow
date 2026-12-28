import React, { useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { Modal, Notice } from 'obsidian';
import { CanvasPreview } from '../../src/components/CanvasPreview.jsx';
import { BrandMark } from '../../src/components/BrandMark.jsx';
import { vaultPath } from './document.mjs';
import { planDeletion, deleteConfirmed, retryBatch } from './deletion.mjs';
import { readPackage, previewImports, importConfirmed } from './import.mjs';
import { insertLink, related } from './related.mjs';
import { pendingText } from './questions.mjs';

export const useStore = store => useSyncExternalStore(store.subscribe, store.snapshot);
export const tell = text => new Notice('Wendaflow · ' + text, 6000);
export function messageOf(error) {
  const msg = String(error?.message || '操作未完成。');
  return /[\u4e00-\u9fff]/.test(msg) && !/Bearer |sk-|token=|[a-z]:\\/i.test(msg) ? msg.slice(0, 420) : '操作未完成，请检查文件、权限与服务状态。';
}
export function attempt(operation) {
  return (...args) => { void Promise.resolve().then(() => operation(...args)).catch(error => tell(messageOf(error))); };
}

class Dialog extends Modal {
  constructor(plugin, title, render, resolve, options) {
    super(plugin.app);
    this.plugin = plugin; this.render = render; this.resolve = resolve; this.options = options;
    this.setTitle(title); this.modalEl.addClass('wendaflow-dialog');
    if (options.wide) this.modalEl.addClass('wendaflow-wide');
  }
  finish = value => { this.value = value; this.close(); };
  abort = () => this.close();
  onOpen() {
    this.plugin.dialogs.add(this);
    this.root = createRoot(this.contentEl);
    this.root.render(<div className="wendaflow-panel">{this.render(this.finish)}</div>);
    this.options.signal?.addEventListener('abort', this.abort, { once: true });
  }
  onClose() {
    this.plugin.dialogs.delete(this);
    this.options.signal?.removeEventListener('abort', this.abort);
    const root = this.root;
    if (root) queueMicrotask(() => root.unmount());
    this.resolve(this.value ?? null);
  }
}
export const dialog = (plugin, title, render, options = {}) => new Promise(resolve => {
  if (options.signal?.aborted || plugin.stopped) { resolve(null); return; }
  new Dialog(plugin, title, render, resolve, options).open();
});
function Controls({ close, action, danger, children }) {
  return <div className="wendaflow-actions">{children}<button type="button" onClick={() => close(null)}>取消</button>
    <button type="submit" className={danger ? 'mod-warning' : 'mod-cta'}>{action}</button></div>;
}
export function confirmAction(plugin, title, description, label, danger = false) {
  return dialog(plugin, title, close => <form onSubmit={e => { e.preventDefault(); close(true); }}>
    <p>{description}</p><Controls close={close} action={label} danger={danger}/></form>);
}
export const inputDialog = (plugin, title, label, initial = '', button = '确定') => dialog(plugin, title, close =>
  <form onSubmit={e => { e.preventDefault(); const v = e.currentTarget.elements.value.value.trim(); if (v) close(v); }}>
    <label>{label}<input autoFocus name="value" defaultValue={initial} required/></label>
    <Controls close={close} action={button}/></form>);

export async function approve(plugin, detail, signal, node) {
  const name = plugin.notes.lookup(node).entry?.title || node.path;
  const turn = detail.kind === 'permissions';
  const action = { file: '修改文件', command: '执行命令', network: '访问网络', permissions: '增加权限' }[detail.kind];
  const answer = await dialog(plugin, 'Codex 请求批准', close => <>
    <p><strong>{name}</strong> 请求{action}。{turn ? '批准后仅在当前轮次生效。' : '批准后仅对本次操作生效。'}</p>
    {detail.reason && <p>{detail.reason}</p>}
    <pre>{detail.detail}</pre><small>工作目录　{detail.cwd}</small>
    <div className="wendaflow-actions"><button autoFocus onClick={() => close(false)}>拒绝</button>
      <button className="mod-warning" onClick={() => close(true)}>{turn ? '允许本轮' : '仅允许这次'}</button></div></>, { signal });
  return !signal.aborted && answer === true;
}

export async function askDelete(plugin, board, ids = null) {
  const plan = await planDeletion(board, ids);
  const result = await dialog(plugin, plan.whole ? '删除画布' : '删除所选节点', close =>
    <form onSubmit={e => { e.preventDefault(); close({ trash: e.currentTarget.elements.trash.checked }); }}>
      <p><strong>{plan.name}</strong>　{plan.ids.length} 个节点 · {plan.targets.length} 篇关联笔记</p>
      <p>{plan.whole ? '画布文件将移至库内回收站。' : '仅移除所选节点和相连边。未选中的后代保留在原位。'}</p>
      <div className="wendaflow-list" aria-label="受影响文件">
        {plan.whole && <div>{plan.path} · 画布</div>}
        {plan.names.map((v, i) => <div key={i}>{v}</div>)}
        {plan.targets.map(t => <div key={t.noteId}><code>{t.path}</code>{t.reason && <small>　跳过 · {t.reason}</small>}</div>)}
      </div>
      <label className="wendaflow-check"><input type="checkbox" name="trash" defaultChecked={!plan.whole && plan.ids.length === 1}/>同时将关联笔记移至回收站</label>
      <small>附件、共享笔记和原生会话始终保留。</small>
      <Controls close={close} danger action={plan.whole ? '删除画布' : '删除所选节点'}/>
    </form>);
  if (!result) return false;
  const batch = await deleteConfirmed(board, plan, result.trash);
  if (plan.whole) plugin.closeBoard(board);
  for (const id of plan.ids) plugin.questions.cancel(board, { id });
  if (batch.targets.some(t => t.status === 'failed' || t.status === 'skipped')) await recovery(plugin, batch.id);
  else tell(result.trash ? '已回收 ' + batch.targets.filter(t => t.status === 'trashed').length + ' 篇笔记。' : '已完成，关联笔记和附件已保留。');
  return true;
}

const labels = { kept: '已保留', trashed: '已回收', failed: '失败', pending: '待处理', skipped: '已跳过' };
export async function recovery(plugin, only) {
  const batches = Object.values(plugin.journal.state.batches).filter(b => !only || b.id === only).reverse();
  const pending = new Map(Object.entries(plugin.journal.state.cards).filter(([, c]) => c.pending).map(([key, c]) => [key, c.pending]));
  for (const [key, answer] of plugin.questions.results) pending.set(key, answer);
  const id = await dialog(plugin, '恢复与删除记录', close => <>
    {!batches.length && !pending.size && <p>没有待恢复的回答或删除记录。</p>}
    {[...pending].map(([key, answer]) => <details key={key}><summary>未保存回答 · {answer.question.slice(0, 28)}</summary>
      <pre>{pendingText(answer)}</pre><button onClick={attempt(async () => {
        await navigator.clipboard.writeText(pendingText(answer)); tell('已复制回答。');
      })}>复制回答</button></details>)}
    {batches.map(b => <div className="wendaflow-row" key={b.id}>
      <strong>{b.name} · {new Date(b.created).toLocaleString()}</strong>
      <small>{b.detached ? b.whole ? '画布已回收' : '所选节点已移除' : '画布更改尚未确认，未处理笔记'}</small>
      {b.targets.map(f => <div key={f.noteId}>{f.path} · {labels[f.status]} {f.reason}</div>)}
      {b.detached && b.trashNotes && b.targets.some(f => ['pending', 'failed'].includes(f.status)) &&
        <button onClick={() => close(b.id)}>重试未完成的回收</button>}
    </div>)}
    <div className="wendaflow-actions"><button onClick={() => close(null)}>关闭</button></div></>);
  if (id && await confirmAction(plugin, '重试回收', '仅重试上次已勾选、身份仍然一致且未完成的文件。', '重试回收', true)) {
    await retryBatch(plugin.hub, id); return recovery(plugin, id);
  }
}

export async function repair(plugin, board, node) {
  const { issue, matches } = await plugin.notes.find(node, true);
  if (!issue) { board.syncPaths(); return; }
  if (matches.length > 1) {
    const path = await dialog(plugin, '选择要赋予新标识的副本', close => <>
      <p>以下笔记拥有相同的 wf-id。选择副本后，只更改该文件的 wf-id。未选中的原件继续关联此卡。</p>
      {matches.map(entry => <button className="wendaflow-line" key={entry.path} onClick={() => close(entry.path)}>
        {entry.path === node.path ? '原关联位置 · ' : ''}{entry.path}</button>)}</>);
    if (path && await confirmAction(plugin, '更改副本标识', path + ' 将获得新的 wf-id。', '确认赋予新标识')) {
      await plugin.notes.separateCopy(node, path); board.syncPaths();
    }
  } else {
    const path = await inputDialog(plugin, '重新关联缺失笔记', '输入同库内尚未关联的 Markdown 路径。取消可保留空位。', node.path, '核对位置');
    if (path && await confirmAction(plugin, '关联到此卡片', '将在 ' + vaultPath(path) + ' 中写入此卡原有的 wf-id，保留现有正文。', '确认关联')) {
      await plugin.notes.reconnect(node, path); board.syncPaths(); await board.flush();
    }
  }
}

export async function importDialog(plugin) {
  const source = await dialog(plugin, '导入画布副本', close => <>
    <p>请选择网页导出的 WDF、ZIP、JSON 副本，或本库已有笔记的 .wflow 副本。原始文件和网页存储保持不变。</p>
    <input type="file" accept=".wdf,.zip,.json,.wflow" onChange={e => { if (e.target.files[0]) close(e.target.files[0]); }}/>
  </>);
  if (!source) return;
  if (source.size > 129 * 1024 * 1024) throw Error('文件过大，请分批导出。');
  const inputs = readPackage(new Uint8Array(await source.arrayBuffer()), source.name);
  const plans = await previewImports(plugin.hub, inputs);
  const accept = await dialog(plugin, '确认导入范围', close => <form onSubmit={e => { e.preventDefault(); close(true); }}>
    {plans.map((p, i) => <div className="wendaflow-row" key={i}>
      <strong>{p.board.name}</strong><small>{p.manifest.folder}</small>
      <div>{p.board.nodes.length} 个节点 · {p.edges} 条连线 · {p.histories} 轮历史 · {p.attachments} 个附件 · {p.native} 个原生定位</div>
      {[...p.conflicts, ...p.manifest.warnings].map((w, j) => <small key={j}>{w}</small>)}
    </div>)}
    <p>在独立目录中写入笔记、画布与导入清单。原生定位在发送前由本机 CLI 核验。</p>
    <Controls close={close} action="确认导入"/></form>);
  if (!accept) return;
  for (const plan of plans) {
    const board = await importConfirmed(plugin.hub, plan);
    await plugin.openBoard(board.file);
  }
  tell('导入完成。可在各目标目录查看导入清单。');
}

export async function relatedDialog(plugin, file) {
  await plugin.indexed;
  const rows = await related(plugin.hub, file);
  function Candidates({ close }) {
    const [query, setQuery] = useState('');
    const filtered = rows.filter(r => [r.title, r.name, ...r.reasons].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
    return <><input type="search" placeholder="筛选标题、画布或匹配理由" autoFocus value={query} onChange={e => setQuery(e.target.value)}/>
      {!filtered.length && <p>暂未找到相关节点。可以从标题、标签或已有链接寻找更多线索。</p>}
      {filtered.map(row => <div className="wendaflow-row" key={row.node.id}>
        <strong>{row.title}</strong><small>{row.name} · {row.reasons.join(' · ')} · {row.linked ? '已链接' : '未链接'}</small>
        <div className="wendaflow-actions">{[['打开笔记', 'open'], ['定位到画布', 'locate'], ['插入双链', 'insert']].map(([label, action]) =>
          <button key={action} disabled={action === 'insert' && row.linked} onClick={() => close({ action, row })}>{label}</button>)}</div>
      </div>)}</>;
  }
  const choice = await dialog(plugin, '潜在关联节点 · ' + file.basename, close => <Candidates close={close}/>);
  if (!choice) return;
  const { action, row } = choice;
  if (action === 'open') await plugin.notes.open(row.node);
  if (action === 'locate') await plugin.openBoard(row.canvas, row.node.id);
  if (action === 'insert') tell(await insertLink(plugin.hub, file, row) ? '已将双链插入当前笔记末尾。' : '笔记中已有此链接。');
}

export async function library(plugin, current) {
  const items = await plugin.hub.list();
  const choice = await dialog(plugin, 'Wendaflow', close => <>
    <div className="wendaflow-library-head"><BrandMark size={32}/><strong>我的画布</strong><span className="wendaflow-grow"/>
      <button onClick={() => close('import')}>导入</button><button className="mod-cta" onClick={() => close('new')}>新建画布</button></div>
    {!items.length && <p>新建一张画布，让第一个问题成为起点。每张内容卡都对应一篇可独立阅读的笔记。</p>}
    <div className="wendaflow-library">{items.map(({ file, doc, issue }) => <div key={file.path} className="wendaflow-library-item">
      <button disabled={!doc} onClick={() => close({ file, reuse: current })} title={file.path}>
        <CanvasPreview summary={{ nodes: doc?.nodes.slice(0, 72) || [] }}/><strong>{doc?.name || file.basename}</strong>
        <small>{issue || file.path}</small>
      </button>{current && doc && <button onClick={() => close({ file })}>在新标签页打开</button>}
    </div>)}</div></>, { wide: true });
  if (choice === 'new') return plugin.newBoard();
  if (choice === 'import') return importDialog(plugin);
  if (choice?.file) return plugin.openBoard(choice.file, null, choice.reuse);
}

export function statusDialog(plugin) {
  function Status() {
    useStore(plugin.service);
    return <><p>{plugin.service.message}</p><p>连接仅使用本机子进程的标准输入输出。离线时仍可浏览、编辑和整理画布。</p>
      <small>已加载 {plugin.service.models.length} 个模型。首次使用前请安装并登录 Codex CLI。更换账号或配置后可手动重连。</small>
      <div className="wendaflow-actions"><button onClick={attempt(() => recovery(plugin))}>恢复记录</button>
        <button className="mod-cta" onClick={attempt(() => plugin.service.reconnect())}>重新连接</button></div></>;
  }
  return dialog(plugin, '本机服务', () => <Status/>);
}

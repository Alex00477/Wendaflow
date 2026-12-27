import React, { useEffect, useRef, useState } from 'react';
import { realpath } from 'node:fs/promises';
import { frozenPoint } from './document.mjs';
import { effortFor, workspaceContainsVault, workspacePath } from './service.mjs';
import { attempt, confirmAction, dialog, inputDialog, messageOf, tell, useStore } from './dialogs.jsx';
import { pendingText } from './questions.mjs';

async function chooseFolder() {
  let remote;
  try { remote = require('electron').remote || require('@electron/remote'); } catch { /* Manual field remains available. */ }
  if (!remote?.dialog?.showOpenDialog) throw Error('当前宿主不提供系统选择窗口，请粘贴工作区绝对路径。');
  const result = await remote.dialog.showOpenDialog(remote.getCurrentWindow(), { title: '选择本次工作目录', properties: ['openDirectory'] });
  if (!result.canceled) return result.filePaths[0];
}

async function material(file) {
  if (file.size > 6 * 1024 * 1024) throw Error('单个材料需小于 6 MB。');
  if (/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    const dataUrl = 'data:' + file.type + ';base64,' + Buffer.from(await file.arrayBuffer()).toString('base64');
    return { name: file.name, dataUrl };
  }
  if (!/\.(md|txt|csv|json|xml|html|css|js|ts|py|mjs|ya?ml|svg)$/i.test(file.name)) throw Error('仅支持图片或 UTF-8 文本材料。');
  return { name: file.name, text: new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) };
}

function Composer({ plugin, board, node, parent, kind, close, initial }) {
  const { settings, questions, service } = plugin;
  useStore(service);
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState(initial || (node && board.card(node.id)?.draft) || '');
  const [choice, setChoice] = useState(settings.model);
  const [levels, setLevels] = useState(settings.efforts);
  const [workspace, setWorkspace] = useState('');
  const [tools, setTools] = useState(false), [picking, setPicking] = useState(false);
  const [files, setFiles] = useState([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const draft = useRef(prompt);
  const selected = service.models.find(m => m.value === choice) || (!choice ? service.models.find(m => m.isDefault) || service.models[0] : null);
  const effort = effortFor(selected, levels);
  const parentState = parent && board.card(parent.id);
  useEffect(() => {
    if (!node) return;
    draft.current = prompt;
    const timer = setTimeout(() => questions.draft(board, node, prompt).catch(() => setError('草稿未保存，请检查本机存储。')), 300);
    return () => clearTimeout(timer);
  }, [prompt]);
  useEffect(() => () => { if (node) void questions.draft(board, node, draft.current).catch(() => {}); }, []);
  const choose = async () => {
    setPicking(true);
    try { const folder = await chooseFolder(); if (folder) setWorkspace(folder); }
    finally { setPicking(false); }
  };
  async function submit(send) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (send && (!prompt.trim() || !selected || service.phase !== 'ready')) throw Error('请输入问题并选择当前可用的 CLI 模型。');
      const path = send ? await workspacePath(workspace) : '';
      const vault = await realpath(plugin.app.vault.adapter.getBasePath());
      if (path && workspaceContainsVault(path, vault) && !await confirmAction(plugin, '工作区与笔记库重叠',
        '此目录覆盖笔记库或位于其中。CLI 工具可能读取笔记和附件，只读权限不能阻止读取。确认将此目录用于本次请求吗？', '确认使用此目录', true)) return;
      const attachments = send ? await Promise.all(files.map(material)) : [];
      let base = null;
      if (parent) {
        const card = board.card(parent.id);
        if (card?.phase === 'legacy' || !card) throw Error('此卡缺少已完成的原生轮次。请另建独立根卡。');
        base = frozenPoint(card);
        if (!base && !await confirmAction(plugin, '没有可继承的已完成轮次',
          '子卡将从空上下文开始。即使父卡稍后收到回答，继承点也不会改变。', '从空上下文开始')) return;
      }
      if (send) {
        settings.model = selected.value; settings.efforts = levels;
        await plugin.saveSettings();
      }
      close({ send, title, text: prompt.trim(), base, model: selected?.value, effort, workspace: path, tools, attachments });
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  return <form className="wendaflow-composer" onSubmit={e => { e.preventDefault(); void submit(true); }}>
    {parent && <small>{kind === 'branch' ? '分支自' : '继续自'}「{plugin.notes.lookup(parent).entry?.title}」 · {frozenPoint(parentState) ? '只继承创建时的原生轮次' : '暂无已完成轮次'}</small>}
    {!node && <input aria-label="卡片标题" placeholder="标题，可留空使用首问摘要" value={title} onChange={e => setTitle(e.target.value)}/>}
    <textarea value={prompt} autoFocus rows={5} placeholder="输入这张卡的第一个问题…" onChange={e => setPrompt(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(true); } }}/>
    <div className="wendaflow-fields"><label>CLI 模型<select value={selected?.value || ''} onChange={e => setChoice(e.target.value)}>
      {!selected && <option value="">{choice ? '原模型不可用，请重新选择' : '请选择模型'}</option>}
      {service.models.map(m => <option key={m.value} value={m.value}>{m.label === m.value ? m.value : m.label + ' · ' + m.value}</option>)}
    </select></label><label>推理强度<select value={effort || ''} disabled={!selected?.supportedReasoningEfforts.length}
      onChange={e => setLevels({ ...levels, [selected.value]: e.target.value })}>
      {!effort && <option value="">CLI 默认</option>}
      {selected?.supportedReasoningEfforts.map(level => <option key={level} value={level}>{level}</option>)}
    </select></label></div>
    <label>本次工作区</label>
    <div className="wendaflow-inline"><input value={workspace} placeholder="留空使用独立空目录" onChange={e => setWorkspace(e.target.value)}/>
      <button type="button" onClick={attempt(choose)} disabled={picking}>选择</button>
      <button type="button" onClick={() => setWorkspace('')}>清空</button></div>
    {picking && <small>若选择窗口被遮挡，请用系统任务切换器查看。也可取消后手填。</small>}
    <details><summary>本次材料与工具{files.length ? ' · ' + files.length + ' 份材料' : ''}{tools ? ' · 已允许工具' : ''}</summary>
      <input type="file" multiple onChange={e => { const list = [...e.target.files];
        if (list.length > 6 || list.reduce((sum, f) => sum + f.size, 0) > 12 * 1024 * 1024) { e.target.value = ''; setFiles([]); setError('最多 6 份材料，合计不超过 12 MB。'); }
        else { setFiles(list); setError(''); }
      }}/>
      <label className="wendaflow-check"><input type="checkbox" checked={tools} onChange={e => setTools(e.target.checked)}/>允许本次请求使用本机 CLI 工具</label>
      <small>默认关闭环境工具。打开后，CLI 只读沙箱仍可能读取工作区以外的文件，包括笔记。升级权限时逐次询问，关闭弹窗即拒绝。</small>
    </details>
    <small>仅发送问题、明确选择的材料和原生历史。卡片正文不会自动加入。</small>
    {service.phase !== 'ready' && <div className="wendaflow-inline"><small>{service.message}</small>
      <button type="button" onClick={attempt(() => service.reconnect())}>重连</button></div>}
    {error && <p className="wendaflow-warning">{error}</p>}
    <div className="wendaflow-actions"><button type="button" onClick={() => close(null)}>取消</button>
      {!node && <button type="button" disabled={busy} onClick={() => submit(false)}>{prompt.trim() ? '先存草稿' : '先建空卡'}</button>}
      <button type="submit" disabled={busy || !prompt.trim() || !selected || service.phase !== 'ready'} className="mod-cta">{node ? '发送' : '创建并发送'}</button></div>
  </form>;
}

export async function compose(plugin, board, options, focus) {
  const { parent, node, kind, x, y } = options;
  void plugin.service.ensure().catch(() => {});
  if (node && !plugin.questions.info(board, node).canSend) throw Error('这张卡不能再次发送，请从＋创建子卡。');
  if (parent && (!board.card(parent.id) || board.card(parent.id).phase === 'legacy')) {
    if (await confirmAction(plugin, '原生历史不可用', '旧笔记仍可阅读和编辑。要从空上下文新建独立根卡吗？', '新建独立根卡')) {
      return compose(plugin, board, { x: parent.x + parent.width + 132, y: parent.y }, focus);
    }
    return;
  }
  const title = node ? '首次提问' : parent ? (kind === 'branch' ? '分支' : '继续') : '新建问题';
  const input = await dialog(plugin, title, close => <Composer {...options} plugin={plugin} board={board} close={close}/>);
  if (!input) return;
  const target = node || await board.create({ parentId: parent?.id, kind, x, y, title: input.title, question: input.text, base: input.base });
  if (!node) focus(target.id);
  if (input.send) await plugin.questions.send(board, target, input);
}

export async function inspectAnswer(plugin, board, node) {
  const state = plugin.questions.info(board, node);
  if (!state.pending) return;
  const save = await dialog(plugin, '回答已生成 · 检查追加内容', close => <>
    <p>仅在笔记标识唯一且文件仍存在时，将以下问答追加到当前正文末尾。不会重新发送问题。</p>
    <pre>{pendingText(state.pending)}</pre>
    <div className="wendaflow-actions"><button onClick={() => close(null)}>稍后处理</button>
      <button className="mod-cta" onClick={() => close(true)}>只重试保存</button></div></>);
  if (save) await plugin.questions.persist(board, node);
}

export async function relocate(plugin, board, node) {
  const value = await inputDialog(plugin, '重新定位原生轮次', '仅用于修复失效定位。输入线程 ID 和已完成的轮次 ID，以空格隔开。', '', '核对轮次');
  if (!value) return;
  const [threadId, turnId] = value.split(/\s+/);
  await plugin.questions.relocate(board, node, { threadId, turnId });
  tell('已核对原生轮次，可以重试首次提问。');
}

import React, { useState } from 'react';
import { noteInfo } from './markdown.mjs';
import { editors } from './notes.mjs';
import { attempt, confirmAction, dialog } from './dialogs.jsx';

export async function noteCopy(app, file) {
  if (file?.extension !== 'md' || app.vault.getFileByPath(file.path) !== file) throw Error('请从本库选择 Markdown 笔记。');
  const raw = editors(app, file)[0]?.editor.getValue() ?? await app.vault.read(file);
  const { body, id } = noteInfo(raw);
  return (id ? body.replace(/^# [^\n]*\r?\n/, '') : body).trim();
}

export function TextInput({ plugin, text, setText }) {
  const [filter, search] = useState('');
  const files = filter.trim() ? plugin.app.vault.getMarkdownFiles().filter(f => f.path.toLowerCase().includes(filter.toLowerCase())).slice(0, 30) : [];
  return <>
    <small>仅保存文本副本。创建下一张对话卡时按路径依次加入开头，原笔记保持不变。</small>
    <input type="search" placeholder="搜索本库笔记，点击导入正文副本" value={filter} onChange={e => search(e.target.value)}/>
    {filter && <div className="wendaflow-results">{!files.length && '未找到笔记'}{files.map(file => <button type="button" className="wendaflow-line" key={file.path}
      onClick={attempt(async () => { const value = await noteCopy(plugin.app, file); setText(old => [old, value].filter(Boolean).join('\n\n')); search(''); })}>{file.path}</button>)}</div>}
    <textarea placeholder="输入文本或导入笔记…" autoFocus rows={8} value={text} onChange={e => setText(e.target.value)}/>
  </>;
}

function EditPreset({ close, item }) {
  const [label, setLabel] = useState(item?.label || ''), [body, setBody] = useState(item?.body || '');
  return <form onSubmit={e => { e.preventDefault(); close({ label: label.trim(), body: body.trim(), id: item?.id || crypto.randomUUID() }); }}>
    <input autoFocus placeholder="预制名称" value={label} onChange={e => setLabel(e.target.value)}/>
    <textarea rows={7} placeholder="预制内容" value={body} onChange={e => setBody(e.target.value)}/>
    <div className="wendaflow-actions"><button type="button" onClick={() => close(null)}>取消</button>
      <button className="mod-cta" disabled={!label.trim() || !body.trim()}>保存预制</button></div></form>;
}
export function Presets({ plugin, use }) {
  const [items, setItems] = useState(plugin.settings.presets || []);
  const [id, choose] = useState('');
  const current = items.find(p => p.id === id);
  const save = async (list, selected) => {
    const previous = plugin.settings.presets;
    if (previous && previous !== items) throw Error('预制列表已在其他窗口更新，请重新打开输入框。');
    plugin.settings.presets = list;
    try { await plugin.saveSettings(); setItems(list); choose(selected); }
    catch { plugin.settings.presets = previous; throw Error('预制保存失败，请重试。'); }
  };
  const edit = async item => {
    const value = await dialog(plugin, item ? '编辑预制' : '添加预制', close => <EditPreset item={item} close={close}/>);
    if (value) await save(item ? items.map(p => p.id === id ? value : p) : [...items, value], value.id);
  };
  return <div className="wendaflow-inline wendaflow-presets">
    <select aria-label="预制 prompt" value={id} onChange={e => choose(e.target.value)}><option value="">预制 prompt</option>
      {items.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
    <button type="button" onClick={attempt(() => edit())}>添加预制</button>
    {current && <><button type="button" onClick={() => use(old => [old, current.body].filter(Boolean).join('\n\n'))}>插入</button>
      <button type="button" onClick={attempt(() => edit(current))}>编辑</button>
      <button type="button" onClick={attempt(async () => {
        if (await confirmAction(plugin, '删除预制', current.label, '确认删除', true)) await save(items.filter(p => p.id !== id), '');
      })}>删除</button></>}
  </div>;
}

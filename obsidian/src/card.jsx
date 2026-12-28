import { displayTitle } from './summary.mjs';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Menu } from 'obsidian';
import { AppIcon } from '../../src/components/icons.jsx';
import { STATES, STATE_COLORS } from './markdown.mjs';
import { NoteBody } from './render.jsx';
import { attempt, repair, confirmAction, useStore } from './dialogs.jsx';
import { inspectAnswer, relocate } from './composer.jsx';

export function menuAt(e, items) {
  e.preventDefault(); e.stopPropagation();
  const menu = new Menu();
  for (const item of items.filter(Boolean)) {
    if (item === '-') menu.addSeparator();
    else menu.addItem(row => {
      row.setTitle(item[0]).setIcon(item[1]).onClick(attempt(item[2]));
      if (item[3]) row.setWarning(true);
    });
  }
  menu.showAtMouseEvent(e.nativeEvent || e);
}
const control = 'button,a,input,select,textarea,video,audio,summary,[data-wf-control],.internal-link,.external-link';
const toolNames = { commandExecution: '命令', fileChange: '文件', mcpToolCall: '工具', webSearch: '搜索' };

function Conversation({ plugin, board, n, compose, disabled }) {
  const { questions } = plugin;
  const { phase, running, message, card, canSend, saving } = questions.info(board, n);
  if (phase === 'saved') return null;
  if (phase === 'sending') return <div className="wendaflow-generation" data-wf-control="stream">
    <div className="wendaflow-inline"><span>{running.text ? '正在回答' : '正在思考…'}</span>
      <button onClick={() => questions.cancel(board, n)}>取消</button></div>
    {running.review && <small>Codex 自动审查 · {running.review}</small>}
    {running.tools.length > 0 && <small>已调用 {running.tools.map(t => toolNames[t] || '工具').join('、')}</small>}
    <div className="wendaflow-stream">{running.text}</div>
  </div>;
  if (phase === 'pending') return <div className="wendaflow-generation"><div>{saving ? '正在保存回答…' : '回答已生成，笔记未保存'}</div>
    {!saving && <button onClick={attempt(() => inspectAnswer(plugin, board, n))}>查看并重试保存</button>}</div>;
  if (phase === 'interrupted') return <div className="wendaflow-generation"><p>上次请求中断。请先尝试找回原回答。</p>
    <button onClick={attempt(() => questions.recover(board, n))}>恢复回答</button>
    <button onClick={attempt(async () => { if (await confirmAction(plugin, '重新发送可能产生额外费用', '请先在 CLI 检查上次请求是否已完成。确认允许再次发送吗？', '允许重试', true)) await questions.allowRetry(board, n); })}>仍要重试</button></div>;
  if (phase === 'legacy' || phase === 'missing') return <small className="wendaflow-hint">无可核实的本机轮次 · 可阅读和编辑</small>;
  return <div className="wendaflow-generation">
    {message && <small className="wendaflow-warning">{message}</small>}
    {canSend && <button className="wendaflow-ask" disabled={disabled} onClick={attempt(() => compose({ node: n }))}>
      <AppIcon name="chat"/>{phase === 'empty' ? (card?.draft ? '继续填写草稿' : '首次提问') : '重试首次提问'}</button>}
    {phase === 'failed' && card?.base && <><button onClick={attempt(() => relocate(plugin, board, n))}>重新定位</button>
      <button onClick={attempt(() => compose({ x: n.x + n.width + 132, y: n.y, initial: card.draft }))}>另建独立根卡</button></>}
  </div>;
}

export function Card({ plugin, board, n, selected, branches, actions, revision }) {
  useStore(plugin.notes); useStore(plugin.journal); useStore(plugin.questions);
  const ref = useRef(null), press = useRef({});
  const group = n.type === 'group', conversation = n.type === 'conversation';
  const { entry, issue } = group ? {} : plugin.notes.lookup(n);
  const canBranch = conversation || n.type === 'thought';
  const [selection, setSelection] = useState('');
  const selectedText = () => {
    const root = ref.current.querySelector('.wendaflow-content'), range = ref.current.ownerDocument.getSelection();
    return range && root?.contains(range.anchorNode) && root.contains(range.focusNode) ? range.toString().trim() : '';
  };
  const title = displayTitle(n, entry);
  const { measure, begin, select, remove, compose, detach, renameGroup } = actions;
  const open = () => group ? renameGroup(n) : issue ? repair(plugin, board, n) : plugin.notes.open(n);
  const branch = (kind, quote) => { setSelection(''); return compose({ parent: n, kind, quote }); };
  const add = [['继续', 'arrow-right', () => branch('continue')], ['分支', 'git-branch', () => branch('branch')]];
  const fold = () => board.patch(n.id, { folded: !n.folded });
  useLayoutEffect(() => {
    if (n.height || group) return;
    const el = ref.current, Observer = el.ownerDocument.defaultView.ResizeObserver;
    const observer = new Observer(() => { if (el.offsetHeight) measure(n.id, el.offsetHeight); });
    observer.observe(el); return () => observer.disconnect();
  }, [n.id, n.height, group, measure]);
  const style = { left: n.x, top: n.y, width: n.width, height: n.height || (group ? 300 : undefined) };
  const dbl = e => {
    if (e.target.closest(control) || press.current.dragged || e.defaultPrevented) return;
    e.stopPropagation(); e.preventDefault();
    e.currentTarget.ownerDocument.getSelection()?.removeAllRanges();
    attempt(open)();
  };
  const context = e => {
    const quote = canBranch && selectedText();
    if (quote) return menuAt(e, [['引用并继续', 'arrow-right', () => branch('continue', quote)], ['引用并分支', 'git-branch', () => branch('branch', quote)],
      ['复制选文', 'copy', () => navigator.clipboard.writeText(quote)]]);
    if (e.target.closest('a, input, select, textarea')) return;
    if (!selected) select(n.id, false);
    menuAt(e, [group ? ['重命名', 'pencil', open] : [issue ? '检查关联' : '打开笔记', 'file-text', open],
      ...(canBranch ? add : []), branches && [n.folded ? '展开分支' : '收起分支', 'git-branch', fold],
      !group && ['恢复自动高度', 'move-vertical', () => board.patch(n.id, { height: undefined })],
      '-', ['删除所选节点…', 'trash-2', () => remove(n.id, selected), true]]);
  };
  return <article ref={ref} style={style} data-node-id={n.id} data-type={n.type}
    className={'wendaflow-card' + (selected ? ' is-selected' : '') + (group ? ' is-group' : '') + (n.height ? ' is-sized' : '')}
    onDoubleClick={dbl} onContextMenu={context}
    onClickCapture={e => {
      if (press.current.dragged && e.detail && e.target.closest('img,svg,.image-embed') && !e.target.closest('button')) {
        e.preventDefault(); e.stopPropagation();
      }
    }}
    onMouseUp={e => { if (canBranch && !e.target.closest('button')) setSelection(selectedText()); }}
    onDragStartCapture={e => {
      if (e.target.closest('[data-wf-handle]')) { e.preventDefault(); return; }
      if (e.target.closest('.wendaflow-content') && (e.target.closest('img,svg,.image-embed') || e.target.querySelector('img,svg,.image-embed'))) {
        e.preventDefault(); e.stopPropagation();
      }
    }}
    onPointerDown={e => {
      if (e.button === 0 && e.target.closest('.wendaflow-content img,.wendaflow-content svg,.image-embed') && !e.target.closest('button')) {
        press.current = { x: e.clientX, y: e.clientY, dragged: false };
        begin(e, 'move', n); return;
      }
      if (e.button !== 0 || e.target.closest(control)) return;
      press.current = { x: e.clientX, y: e.clientY, dragged: false };
      if (e.target.closest('.wendaflow-card-head')) begin(e, 'move', n);
      else { e.stopPropagation(); select(n.id, e.shiftKey || e.ctrlKey || e.metaKey); }
    }} onPointerMove={e => { const start = press.current; if (e.buttons && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) start.dragged = true; }}>
    <header className="wendaflow-card-head" title={group ? '拖动分组 · 双击重命名' : '拖动卡片 · 双击打开笔记'}>
      <span className="wendaflow-grip" aria-hidden="true">⠿</span><strong>{title}</strong>
      {conversation && entry && <button className="wendaflow-state" disabled={!!issue} title="理解程度" onClick={e => menuAt(e,
        STATES.map((s, i) => [STATE_COLORS[i] + ' ' + s, entry.state === s ? 'check' : 'circle', () => board.setState(n.id, s)]))}>
        <span data-state={STATES.indexOf(entry.state)}/>{entry.state}</button>}
      {branches && <button className="wendaflow-fold" aria-label={n.folded ? '展开分支' : '收起分支'} title={n.folded ? '展开分支' : '只收起这张卡的分支'} onClick={fold}>{n.folded ? '▸' : '▾'}</button>}
    </header>
    {!group && <div className="wendaflow-content">
      {issue && <div className="wendaflow-warning">{issue} · {n.path}<br/><button onClick={attempt(open)}>检查或重新关联</button></div>}
      {entry && <NoteBody app={plugin.app} entry={entry} standalone={n.type === 'diagram'} revision={revision}
        detach={(language, source, point) => attempt(() => detach(language, source, n.id, point))()}/>}
      {conversation && <Conversation plugin={plugin} board={board} n={n} compose={compose} disabled={!!issue}/>}
    </div>}
    {selection && <div className="wendaflow-quote-bar wendaflow-inline" onMouseDown={e => e.preventDefault()}>
      <button onClick={attempt(() => branch('continue', selection))}>引用并继续</button>
      <button onClick={attempt(() => branch('branch', selection))}>引用并分支</button>
      <button aria-label="关闭引用" onClick={() => setSelection('')}>×</button></div>}
    {canBranch && <button className="wendaflow-port" aria-label="继续或分支" title="继续或分支" onClick={e => menuAt(e, add)}>＋</button>}
    <div className="wendaflow-resize" data-wf-control="resize" title="拖动调整大小" onPointerDown={e => begin(e, 'size', n)}/>
  </article>;
}

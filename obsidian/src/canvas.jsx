import { displayTitle } from './summary.mjs';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BrandMark } from '../../src/components/BrandMark.jsx';
import { AppIcon } from '../../src/components/icons.jsx';
import { viewportTransform } from '../../src/canvas/camera.mjs';
import { cameraBounds, cardsInView } from '../../src/canvas/visibility.mjs';
import { diagramDropPosition } from '../../src/canvas/diagram-drag.mjs';
import { Card, menuAt } from './card.jsx';
import { askDelete, attempt, confirmAction, dialog, inputDialog, library, statusDialog, tell, useStore } from './dialogs.jsx';
import { noteCopy } from './inputs.jsx';
import { compose } from './composer.jsx';
import { clamp, edgeColor, edgePath, frame, overlaps, rect, tidy, tree, zoomAt } from './graph.mjs';
import { fence } from './import.mjs';

const controls = 'button,a,input,select,textarea,summary,[data-wf-control],[contenteditable=true]';
const area = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
function IconButton({ title, icon, children, ...props }) {
  return <button title={title} aria-label={title} {...props}>{icon && <AppIcon name={icon}/>}{children}</button>;
}

function Connections({ graph, nodes, selected }) {
  return <svg className="wendaflow-edges" aria-hidden="true" width="1" height="1">
    {nodes.map(n => {
      const parent = graph.byId.get(n.parentId);
      if (!parent) return null;
      const path = edgePath(parent, n), level = graph.levels.get(n.id);
      return <g key={n.id} data-edge={n.edgeKind} data-level={level} data-target={n.id}
        className={selected.has(n.id) || selected.has(n.parentId) ? 'is-active' : ''}>
        <path className="wendaflow-halo" d={path}/>
        <path className="wendaflow-line-path" stroke={edgeColor(level)} d={path}/>
      </g>;
    })}
  </svg>;
}

function ServiceBadge({ plugin }) {
  useStore(plugin.service);
  return <button className="wendaflow-service" data-state={plugin.service.phase} title={plugin.service.message} onClick={() => statusDialog(plugin)}>
    <i/>{plugin.service.phase === 'ready' ? '已连接' : plugin.service.phase === 'connecting' ? '连接中' : '离线'}</button>;
}

export function Canvas({ plugin, board, view }) {
  useStore(board);
  const [selected, setSelected] = useState(new Set());
  const [size, setSize] = useState({ width: 900, height: 680 });
  const [marquee, setMarquee] = useState(null);
  const [revision, setRevision] = useState(0);
  const stage = useRef(null), drag = useRef(null), measurements = useRef(new Map()), frameId = useRef(0);
  const doc = board.doc, camera = doc.viewport, nodes = doc.nodes;
  const graph = useMemo(() => tree(nodes), [nodes]);
  const visible = useMemo(() => nodes.filter(n => graph.visible.has(n.id)), [graph]);
  const picked = new Set([...selected].filter(id => graph.visible.has(id)));
  const mounted = cardsInView(visible, new Map(visible.map(n => [n.id, rect(n)])), cameraBounds(camera, size), picked);
  const canEdit = !board.issue && !board.deleted;
  function screen(clientX, clientY) {
    const box = stage.current.getBoundingClientRect();
    return { x: clientX - box.left, y: clientY - box.top };
  }
  function world(point) {
    const v = board.doc.viewport;
    return { x: (point.x - v.x) / v.zoom, y: (point.y - v.y) / v.zoom };
  }
  const center = () => world({ x: size.width / 2, y: size.height / 2 });
  function updateView(viewport) { if (canEdit) board.update({ viewport }); }
  const zoom = factor => updateView(zoomAt(camera, { x: size.width / 2, y: size.height / 2 }, factor));
  const fit = () => updateView(frame(visible, size));
  const focus = id => {
    const node = board.node(id);
    if (!node || !stage.current) return;
    board.reveal(id);
    setSelected(new Set([id]));
    const { clientWidth: width, clientHeight: height } = stage.current;
    updateView(frame([node], { width, height }, Math.min(1, Math.max(.58, board.doc.viewport.zoom), (width - 48) / node.width)));
    stage.current.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    view.locate = focus;
    if (view.pendingLocation) { const id = view.pendingLocation; view.pendingLocation = null; focus(id); }
    return () => { view.locate = null; };
  });
  const measure = useCallback((id, height) => {
    if (board.issue || board.deleted) return;
    measurements.current.set(id, height);
    if (!frameId.current) frameId.current = stage.current.ownerDocument.defaultView.requestAnimationFrame(() => {
      frameId.current = 0;
      if (!board.issue && !board.deleted) board.measure(measurements.current);
      measurements.current.clear();
    });
  }, [board]);
  useLayoutEffect(() => {
    const el = stage.current, win = el.ownerDocument.defaultView;
    const resize = new win.ResizeObserver(() => { if (el.clientWidth) setSize({ width: el.clientWidth, height: el.clientHeight }); });
    resize.observe(el);
    function wheel(e) {
      if (board.issue || board.deleted || e.target.closest('.wendaflow-figure-scroll,pre,textarea,select')) return;
      const content = e.target.closest('.wendaflow-content');
      if (content && !e.ctrlKey && !e.metaKey && content.scrollHeight > content.clientHeight + 1) return;
      e.preventDefault(); e.stopPropagation();
      const v = board.doc.viewport;
      if (e.shiftKey || (!e.ctrlKey && Math.abs(e.deltaX) > 1)) {
        board.update({ viewport: { ...v, x: v.x - (e.shiftKey ? e.deltaY : e.deltaX), y: v.y - (e.shiftKey ? 0 : e.deltaY) } });
      } else board.update({ viewport: zoomAt(v, screen(e.clientX, e.clientY), v.zoom * Math.exp(-clamp(e.deltaY, -200, 200) * .002)) });
    }
    el.addEventListener('wheel', wheel, { passive: false });
    const refresh = () => setRevision(n => n + 1);
    plugin.attachments.add(refresh);
    return () => { resize.disconnect(); el.removeEventListener('wheel', wheel); plugin.attachments.delete(refresh);
      win.cancelAnimationFrame(frameId.current); board.history.end(board.doc.nodes); };
  }, [board]);
  function select(id, multi) {
    const next = multi ? new Set(picked) : new Set();
    if (next.has(id)) next.delete(id); else next.add(id);
    stage.current.focus({ preventScroll: true }); setSelected(next);
  }
  function begin(e, action = 'pan', node) {
    if (!canEdit || drag.current || (e.button !== 0 && e.button !== 1)) return;
    if (action === 'pan' && e.target.closest(controls + ',.wendaflow-card') && e.button !== 1) return;
    const multi = e.shiftKey || e.ctrlKey || e.metaKey;
    if (action === 'pan' && multi) action = 'select';
    e.stopPropagation();
    const point = screen(e.clientX, e.clientY);
    stage.current.focus({ preventScroll: true });
    let moving = new Set(picked);
    if (node) {
      if (multi && action === 'move' && moving.has(node.id)) { select(node.id, true); return; }
      if (!moving.has(node.id) || action === 'size') {
        moving = multi ? moving : new Set(); moving.add(node.id); setSelected(moving);
      }
      board.history.begin(board.doc.nodes);
    } else if (!multi) setSelected(new Set());
    drag.current = { action, node, point, world: world(point), moving, graph, camera, id: e.pointerId };
    const capture = action === 'move' ? e.target : e.currentTarget;
    if (e.isTrusted) capture.setPointerCapture?.(e.pointerId);
  }
  function move(e) {
    const start = drag.current;
    if (!start || start.id !== e.pointerId || !canEdit) return;
    const p = screen(e.clientX, e.clientY), dx = p.x - start.point.x, dy = p.y - start.point.y;
    if (!start.didMove && Math.hypot(dx, dy) < 3) return;
    start.didMove = true;
    const v = start.camera;
    if (start.action === 'pan') updateView({ ...v, x: v.x + dx, y: v.y + dy });
    if (start.action === 'select') {
      const region = area(start.world, world(p));
      setMarquee(region);
      const chosen = new Set(start.moving);
      for (const n of visible) if (overlaps(n, region)) chosen.add(n.id);
      setSelected(chosen);
    }
    if (start.action === 'move') board.change(ns => ns.map(n => {
      if (!start.moving.has(n.id)) return n;
      const old = start.graph.byId.get(n.id);
      return { ...n, pinned: true, x: old.x + dx / v.zoom, y: old.y + dy / v.zoom };
    }));
    if (start.action === 'size') {
      const box = rect(start.node);
      board.patch(start.node.id, { width: clamp(box.width + dx / v.zoom, 232, 4800), height: clamp(box.height + dy / v.zoom, 140, 3600), pinned: true });
    }
  }
  function end(e) {
    if (drag.current?.id !== e.pointerId) return;
    if (drag.current.node) board.history.end(board.doc.nodes);
    drag.current = null; setMarquee(null);
  }
  function remove(id, alreadySelected) {
    const ids = id && !alreadySelected ? new Set([id]) : picked;
    if (ids.size) return askDelete(plugin, board, ids).then(ok => { if (ok) setSelected(new Set()); });
  }
  const ask = opts => compose(plugin, board, opts, focus);
  async function create(type, position = center()) {
    const x = position.x - 176, y = position.y - 96;
    if (type !== 'group') return ask({ x, y, asText: type === 'thought' });
    const title = await inputDialog(plugin, '新建分组框', '分组名称', '分组', '创建');
    if (title) focus((await board.create({ type, title, x, y, width: 640, height: 400 })).id);
  }
  const detach = async (language, source, id, point) => {
    const node = board.node(id);
    if (!node || !stage.current) return;
    const position = point ? diagramDropPosition({ ...point, rect: stage.current.getBoundingClientRect(),
      viewport: board.doc.viewport, width: 580, height: 420 }) : { x: node.x + node.width + 132, y: node.y };
    if (!position) return;
    if (!source || !['svg', 'mermaid'].includes(language)) throw Error('无法读取图表源码。');
    const n = await board.create({ type: 'diagram', title: language === 'svg' ? 'SVG 图表' : 'Mermaid 图表', content: fence(language, source),
      ...position, width: 580, height: 420 });
    focus(n.id);
  };
  function draggedNotes(transfer) {
    const source = plugin.app.dragManager?.draggable;
    const files = source?.files || (source?.file ? [source.file] : []);
    const valid = files.filter(f => f?.extension === 'md' && plugin.app.vault.getFileByPath(f.path) === f);
    if (valid.length) return valid;
    const value = transfer.getData('text/plain').trim();
    const link = /^!?\[\[([^|#\]]+)(?:\|[^\]]*)?\]\]$/.exec(value)?.[1];
    const file = link ? plugin.app.metadataCache.getFirstLinkpathDest(link, board.file.path) : plugin.app.vault.getFileByPath(value);
    return file?.extension === 'md' ? [file] : [];
  }
  function drop(e) {
    if (!canEdit) return;
    const files = draggedNotes(e.dataTransfer);
    if (!files.length) return;
    e.preventDefault(); e.stopPropagation();
    const { x, y } = world(screen(e.clientX, e.clientY));
    attempt(async () => {
      for (const [i, file] of files.entries()) {
        const content = await noteCopy(plugin.app, file);
        const copy = await board.create({ type: 'thought', title: file.basename, content, x, y: y + i * 260 });
        focus(copy.id);
      }
    })();
  }
  async function renameGroup(n) {
    const label = await inputDialog(plugin, '重命名分组', '分组名称', n.label);
    if (label) board.patch(n.id, { label });
  }
  async function locate() {
    function Search({ close }) {
      const [query, setQuery] = useState('');
      const matches = nodes.map(n => ({ n, label: displayTitle(n, plugin.notes.lookup(n).entry) }))
        .filter(item => item.label.toLowerCase().includes(query.toLowerCase()));
      return <><input autoFocus type="search" placeholder="搜索卡片标题" value={query} onChange={e => setQuery(e.target.value)}/>
        {!matches.length && <p>没有匹配节点。</p>}
        {matches.slice(0, 100).map(({ n, label }) => <button key={n.id} className="wendaflow-line" onClick={() => close(n.id)}>{label}</button>)}</>;
    }
    const id = await dialog(plugin, '定位到节点', close => <Search close={close}/>);
    if (id) focus(id);
  }
  function align() { board.change(tidy); updateView(frame(board.doc.nodes.filter(n => graph.visible.has(n.id)), size)); }
  function keys(e) {
    if (e.target.closest(controls) || e.nativeEvent.isComposing || !canEdit) return;
    const modifier = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    let fn;
    if (modifier && key === 'z') fn = () => e.shiftKey ? board.redo() : board.undo();
    else if (modifier && key === 'y') fn = () => board.redo();
    else if (modifier && key === 's') fn = () => board.flush();
    else if (modifier && key === 'a') fn = () => setSelected(new Set(visible.map(n => n.id)));
    else if (modifier && key === 'f') fn = locate;
    else if (modifier) return;
    else if ((key === 'delete' || key === 'backspace') && picked.size) fn = () => remove();
    else if (key === 'escape') fn = () => setSelected(new Set());
    else if (key === 'enter' && picked.size === 1) fn = () => { const n = board.node([...picked][0]); if (n?.noteId) return plugin.notes.open(n); };
    else if (key === '0') fn = fit;
    else if (key === '+' || key === '=') fn = () => zoom(camera.zoom * 1.2);
    else if (key === '-') fn = () => zoom(camera.zoom / 1.2);
    else if (key === 'n') fn = () => create('conversation');
    else if (picked.size && key.startsWith('arrow')) fn = () => {
      const step = e.shiftKey ? 40 : 8;
      board.change(ns => ns.map(n => !picked.has(n.id) ? n : { ...n, pinned: true,
        x: n.x + (key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0),
        y: n.y + (key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0) }));
    };
    if (fn) { e.preventDefault(); e.stopPropagation(); attempt(fn)(); }
  }
  const createItems = p => [['新建问题', 'message-square-plus', () => create('conversation', p)], ['新建文本节点', 'file-plus', () => create('thought', p)],
    ['新建分组框', 'group', () => create('group', p)]];
  const actions = { begin, select, measure, remove, compose: ask, detach, renameGroup };
  return <div className="wendaflow-shell">
    <div className="wendaflow-bar">
      <button className="wendaflow-library-button" title="切换或新建画布" onClick={attempt(() => library(plugin, view))}>
        <BrandMark size={25}/><strong>{doc.name}</strong><span>⌄</span></button>
      <ServiceBadge plugin={plugin}/><span className="wendaflow-grow"/>
      <IconButton title="定位到节点" icon="focus" onClick={attempt(locate)}/>
      <IconButton title="自动整理" icon="arrange" disabled={!canEdit} onClick={align}/>
      <IconButton title="撤销" icon="undo" disabled={!canEdit || !board.history.past.length} onClick={() => board.undo()}/>
      <IconButton title="重做" icon="redo" disabled={!canEdit || !board.history.future.length} onClick={() => board.redo()}/>
      <IconButton title="更多画布操作" onClick={e => menuAt(e, [['新建画布', 'plus', () => plugin.newBoard()],
        ['重命名画布', 'pencil', async () => {
          const name = await inputDialog(plugin, '重命名画布', '同步重命名画布及独占笔记，按本库链接设置更新链接。共享笔记保留原名。', board.doc.name);
          if (name) {
            const failed = await board.rename(name);
            if (failed.length) tell('有 ' + failed.length + ' 篇笔记未同步，请检查共享或失联后用相同名称重试。' + failed.slice(0, 3).join('、'));
          }
        }],
        ['导入副本…', 'import', () => plugin.import()], ['另存画布副本', 'copy', () => plugin.saveCopy(board)],
        ['保存画布', 'save', () => board.flush()], ['恢复记录', 'history', () => plugin.recovery()], '-',
        ['删除画布…', 'trash-2', () => askDelete(plugin, board), true]])}>•••</IconButton>
    </div>
    {!canEdit && <div className="wendaflow-alert"><span>{board.issue || '画布已移除。'}</span>
      <button onClick={attempt(() => board.retry())}>重试</button><button onClick={attempt(() => plugin.saveCopy(board))}>另存副本</button>
      <button onClick={attempt(async () => { if (await confirmAction(plugin, '重新载入', '将丢弃当前尚未保存的画布位置变更。笔记不受影响。', '重新载入')) await board.checkExternal(true); })}>重新载入</button></div>}
    <div ref={stage} tabIndex={0} className="wendaflow-stage" aria-label={doc.name + ' 画布'}
      style={{ backgroundPosition: camera.x + 'px ' + camera.y + 'px', backgroundSize: clamp(24 * camera.zoom, 12, 54) + 'px ' + clamp(24 * camera.zoom, 12, 54) + 'px' }}
      onPointerDown={e => begin(e)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onKeyDownCapture={keys} onContextMenu={e => {
        if (e.target.closest('.wendaflow-card,' + controls)) return;
        menuAt(e, createItems(world(screen(e.clientX, e.clientY))));
      }} onDoubleClick={e => {
        if (e.target === stage.current) attempt(() => create('conversation', world(screen(e.clientX, e.clientY))))();
      }} onDragOver={e => { if (plugin.app.dragManager?.draggable || e.dataTransfer.types.includes('text/plain')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={drop}>
      <div className="wendaflow-world" style={{ transform: viewportTransform(camera) }}>
        <Connections graph={graph} nodes={visible} selected={picked}/>
        {mounted.map(n => <Card key={n.id} plugin={plugin} board={board} n={n} revision={revision} selected={picked.has(n.id)}
          branches={!!graph.branchCount.get(n.id)} actions={actions}/>)}
        {marquee && <div className="wendaflow-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }}/>}
      </div>
      {!nodes.length && <div className="wendaflow-empty">
        <svg viewBox="0 0 170 96" aria-hidden="true"><path d="M24 48H144"/><path stroke="#EA761B" d="M78 48 C110 48 106 15 144 15"/>
          <path stroke="#EA761B" d="M78 48 C110 48 106 81 144 81"/>{[[24,48],[78,48],[144,48],[144,15],[144,81]].map(([x,y]) => <circle key={x+'-'+y} cx={x} cy={y} r="8"/>)}</svg>
        <h2>从一个问题开始</h2><p>在「＋」继续追问或展开分支，双击卡片整理笔记。</p>
        <button className="mod-cta" onClick={attempt(() => create('conversation'))}>新建第一个问题</button>
      </div>}
      <div className="wendaflow-dock" data-wf-control="toolbar">
        <button className="mod-cta" disabled={!canEdit} onClick={e => menuAt(e, createItems(center()))}>＋ 新建</button>
        {picked.size > 0 && <button onClick={attempt(() => remove())}>删除所选 ({picked.size})</button>}
        <span className="wendaflow-count">{visible.length} / {nodes.length} 节点</span>
        <span className="wendaflow-grow"/>
        <div className="wendaflow-zoom"><IconButton title="缩小" onClick={() => zoom(camera.zoom / 1.2)}>−</IconButton>
          <IconButton title="恢复 100%" onClick={() => zoom(1)}>{Math.round(camera.zoom * 100)}%</IconButton>
          <IconButton title="放大" onClick={() => zoom(camera.zoom * 1.2)}>＋</IconButton>
          <IconButton title="适应画布" icon="fit" onClick={fit}/></div>
      </div>
    </div>
  </div>;
}

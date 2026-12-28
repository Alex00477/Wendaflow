import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Component, MarkdownRenderer, MarkdownRenderChild, loadMermaid } from 'obsidian';
import { createRoot } from 'react-dom/client';
import { isId } from './document.mjs';
import createPurify from 'dompurify';
import { imageMarkup, measureDiagram } from '../../src/components/diagramBounds.mjs';
import { getSvgIntrinsicSize, prepareDiagramSvg } from '../../src/components/mermaidMarkdown.mjs';
import { normalizeStandaloneSvgs, sanitizeSvgMarkup } from '../../src/components/svgMarkdown.mjs';
import { svgToDataUrl } from '../../src/components/svgDataUrl.mjs';
import { clamp } from './graph.mjs';

const danger = /(?:javascript\s*:|@import|expression\s*\(|url\s*\(\s*(?!["']?#)|\\[\da-f]{1,6})/i;

// Preserve Mermaid's generated styles and XHTML labels inside an inert image.
// External SVG takes the stricter shared web allowlist before measurement.
function cleanMarkup(raw, generated) {
  const normalized = imageMarkup(raw);
  if (!generated) return sanitizeSvgMarkup(normalized);
  const purify = createPurify(window);
  const clean = purify.sanitize(normalized, { USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ['foreignObject'], FORBID_TAGS: ['script', 'iframe', 'object', 'image', 'img', 'embed', 'video', 'audio', 'animate', 'set'] });
  const root = new DOMParser().parseFromString(imageMarkup(clean), 'image/svg+xml').documentElement;
  if (root.localName !== 'svg') return null;
  for (const node of [root, ...root.querySelectorAll('*')]) {
    if (node.localName === 'style' && danger.test(node.textContent)) node.remove();
    for (const attr of [...node.attributes]) {
      if (/^on/i.test(attr.name) || danger.test(attr.value) || (/href$|^src$/i.test(attr.name) && !attr.value.startsWith('#'))) {
        node.removeAttribute(attr.name);
      }
    }
  }
  root.removeAttribute('style');
  return new XMLSerializer().serializeToString(root);
}

async function prepared(source, language) {
  let raw = source;
  if (language === 'mermaid') {
    if (/^\s*(?:%%\s*\{|click\s|---)|<\s*(script|iframe|img|object|embed|style)\b|\bon\w+\s*=|javascript\s*:/im.test(source)) {
      throw Error('外部交互和图表指令已禁用，原文保留在笔记中。');
    }
    const api = await loadMermaid();
    const mermaid = api.default || api;
    const result = await mermaid.render('wf' + crypto.randomUUID().replaceAll('-', ''), source);
    raw = result.svg;
  }
  const safe = cleanMarkup(raw, language === 'mermaid');
  if (!safe) throw Error('图表源码不完整，缺失的图元无法恢复。');
  const bounds = measureDiagram(safe);
  if (bounds) {
    // getBBox alone excludes marker geometry in Chromium. Reserve scaled
    // marker extents as well as the stroke padding from the shared measurer.
    const svg = new DOMParser().parseFromString(safe, 'image/svg+xml');
    let stroke = 1, marker = 0, transform = 1;
    for (const n of svg.querySelectorAll('[stroke-width]')) stroke = Math.max(stroke, parseFloat(n.getAttribute('stroke-width')) || 0);
    for (const n of svg.querySelectorAll('marker')) marker = Math.max(marker, parseFloat(n.getAttribute('markerWidth')) || 3, parseFloat(n.getAttribute('markerHeight')) || 3);
    for (const n of svg.querySelectorAll('[transform]')) {
      const scale = n.getAttribute('transform').match(/scale\(\s*([\d.]+)/);
      if (scale) transform = Math.max(transform, Number(scale[1]) || 1);
    }
    bounds.margin = Math.max(bounds.margin, Math.min(8192, Math.ceil(marker * stroke * transform + 4)));
  }
  const svg = prepareDiagramSvg(safe, bounds);
  const size = getSvgIntrinsicSize(svg);
  if (!size || size.width > 1e6 || size.height > 1e6) throw Error('缺少可显示的图形尺寸，请在笔记中检查原始源码。');
  return { svg, ...size, url: svgToDataUrl(svg), source: language };
}

function Diagram({ source, language, detach, standalone }) {
  const [diagram, setDiagram] = useState(null), [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const viewport = useRef(null), press = useRef(null);
  useEffect(() => {
    let live = true;
    setError(''); setDiagram(null);
    prepared(source, language).then(value => { if (live) setDiagram(value); }, reason => {
      if (live) setError(reason?.message?.startsWith('图表') ? reason.message : '图表无法完整显示，请在笔记中检查原始源码。');
    });
    return () => { live = false; };
  }, [source, language]);
  if (error) return <div className="wendaflow-warning">{error}</div>;
  if (!diagram) return <div className="wendaflow-muted">正在排版图表…</div>;
  // Pointer capture fixes the origin for the whole gesture. No diagram HTML
  // drag payload can be started by a browser image or accepted from elsewhere.
  const place = e => {
    const start = press.current;
    if (start?.id !== e.pointerId) return;
    press.current = null;
    if (!start.moved) return;
    const stage = e.currentTarget.closest('.wendaflow-stage');
    const box = stage?.getBoundingClientRect();
    if (box && e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom) {
      detach(language, source, { clientX: e.clientX, clientY: e.clientY });
    }
  };
  const resize = value => setZoom(clamp(value, .01, 4));
  return <section className={'wendaflow-figure' + (standalone ? ' is-standalone' : '')} data-wf-control="diagram">
    <div className="wendaflow-figure-bar">
      {detach && <button data-wf-handle="true" title="拖到画布空白处，或单击在右侧创建" draggable={false}
        onPointerDown={e => {
          if (e.button !== 0) return;
          e.stopPropagation();
          press.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
          if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId);
        }} onPointerMove={e => {
          const start = press.current;
          if (start?.id === e.pointerId && Math.hypot(start.x - e.clientX, start.y - e.clientY) > 3) start.moved = true;
        }} onPointerUp={e => {
          if (press.current?.id !== e.pointerId) return;
          if (!press.current.moved) detach(language, source);
          place(e);
        }} onLostPointerCapture={() => { press.current = null; }} onPointerCancel={() => { press.current = null; }}
        onClick={e => { if (e.detail === 0) detach(language, source); }}>⠿ 独立成卡</button>}
      <span className="wendaflow-grow"/>
      <button onClick={() => resize(zoom / 1.35)} aria-label="缩小图表">−</button>
      <button onClick={() => resize(1)} title="原始大小">{Math.round(zoom * 100)}%</button>
      <button onClick={() => resize(zoom * 1.35)} aria-label="放大图表">＋</button>
      <button onClick={() => resize(Math.min((viewport.current.clientWidth - 4) / diagram.width, 1))}>适宽</button>
    </div>
    <div className="wendaflow-figure-scroll" ref={viewport}>
      <img alt={language + ' 图表'} draggable={false} src={diagram.url}
        style={{ width: diagram.width * zoom, height: diagram.height * zoom }} />
    </div>
  </section>;
}

// Keep arbitrary fenced languages inert. An installed Markdown processor for
// a custom code language must never execute imported text on this canvas.
function blocks(markdown) {
  const lines = normalizeStandaloneSvgs(markdown).split(/\r?\n/);
  const parts = [], ordinary = [];
  const flush = () => { if (ordinary.length) parts.push({ type: 'markdown', source: ordinary.splice(0).join('\n') }); };
  for (let i = 0; i < lines.length; i++) {
    const match = /^ {0,3}(`{3,}|~{3,})\s*([^\s`~]*)/.exec(lines[i]);
    if (!match) { ordinary.push(lines[i]); continue; }
    flush();
    const code = [], end = new RegExp('^ {0,3}' + match[1][0] + '{' + match[1].length + ',}\\s*$');
    while (++i < lines.length && !end.test(lines[i])) code.push(lines[i]);
    const language = match[2].toLowerCase();
    parts.push({ type: ['svg', 'mermaid'].includes(language) ? 'diagram' : 'code', language, source: code.join('\n') });
  }
  flush();
  return parts;
}

// Transform just linked notes and our own detached Markdown fragments. Do
// not register a global SVG fence handler that steals unrelated code samples.
function renderSvgs(app, el, path, context, detach, roots) {
  function mount(target, source) {
    const host = target.ownerDocument.createElement('div');
    host.className = 'wendaflow-note-figure';
    target.replaceWith(host);
    const root = createRoot(host), child = new MarkdownRenderChild(host);
    let live = true;
    const cleanup = () => {
      if (!live) return;
      live = false; roots?.delete(cleanup); root.unmount();
      if (roots && host.isConnected) host.replaceWith(target);
    };
    roots?.add(cleanup); child.register(cleanup);
    context.addChild(child);
    Promise.resolve(source).then(raw => {
      if (live) root.render(<Diagram language="svg" source={raw} detach={detach}/>);
    }).catch(() => { if (live) host.textContent = '无法读取 SVG 附件，请检查笔记中的链接。'; });
  }
  for (const code of el.querySelectorAll('pre > code.language-svg')) mount(code.parentElement, code.textContent);
  for (const svg of el.querySelectorAll('svg:not(.svg-icon)')) {
    if (!svg.closest('button,.math,.mermaid,pre,code,svg svg') && el.contains(svg)) mount(svg, svg.outerHTML);
  }
  for (const embed of el.querySelectorAll('.internal-embed[src]')) {
    const link = embed.getAttribute('src').split(/[|#]/, 1)[0];
    if (!/\.svg$/i.test(link)) continue;
    const file = app.metadataCache.getFirstLinkpathDest(link, path);
    if (file?.extension.toLowerCase() !== 'svg') continue;
    // Read only resolved local SVG attachments. The original stays untouched.
    mount(embed, app.vault.read(file));
  }
}

export function registerNoteSvgs(plugin) {
  const roots = new Set();
  plugin.register(() => { for (const cleanup of roots) cleanup(); });
  plugin.registerMarkdownPostProcessor((el, ctx) => {
    if (!isId(ctx.frontmatter?.['wf-id']) && !plugin.notes.entries.has(ctx.sourcePath)) return;
    if (el.closest('[data-wf-fragment]')) return;
    renderSvgs(plugin.app, el, ctx.sourcePath, ctx, undefined, roots);
  }, -100);
}

function NativeText({ app, source, path, detach }) {
  const host = useRef(null);
  useEffect(() => {
    const component = new Component(); component.load();
    const container = host.current, doc = container.ownerDocument, fragment = doc.createElement('div');
    fragment.className = 'markdown-rendered'; fragment.dataset.wfFragment = 'true';
    // Escape raw HTML before any host postprocessor runs. Preserve wiki links,
    // math, tables, callouts and local image/audio/PDF embeds.
    const clean = source.replace(/<(?!https?:\/\/)[!/?a-z][^>]*>/gi, s => s.replaceAll('<', '&lt;').replaceAll('>', '&gt;'))
      .replace(/!\[([^\]]*)\]\(\s*(?:https?:|data:|file:|\/\/)[^)]+\)/gi, '[$1 · 外部图片未加载]')
      .replace(/!\[\[([^\]|#]+)([^\]]*)\]\]/g, (tag, dest, suffix) => {
        const file = app.metadataCache.getFirstLinkpathDest(dest, path);
        return file && ['md', 'canvas', 'wflow'].includes(file.extension) ? '[[' + dest + suffix + ']]' : tag;
      });
    let live = true;
    MarkdownRenderer.render(app, clean, fragment, path, component).then(() => {
      if (!live) return;
      for (const bad of fragment.querySelectorAll('script,iframe,object,embed,style,link')) bad.remove();
      for (const anchor of fragment.querySelectorAll('a[href]')) {
        if (!anchor.classList.contains('internal-link') && !/^https?:|^mailto:/i.test(anchor.getAttribute('href'))) anchor.removeAttribute('href');
      }
      renderSvgs(app, fragment, path, component, detach);
      container.replaceChildren(fragment);
    }).catch(() => { if (live) container.textContent = source; });
    return () => { live = false; component.unload(); container.replaceChildren(); };
  }, [app, source, path]);
  return <div ref={host} onClick={e => {
    const link = e.target.closest('a.internal-link');
    if (!link) return;
    e.stopPropagation(); e.preventDefault();
    const target = link.getAttribute('data-href') || link.getAttribute('href');
    if (target) void app.workspace.openLinkText(target, path, 'split');
  }}/>;
}

export function NoteBody({ app, entry, detach, standalone, revision }) {
  const parts = useMemo(() => blocks(entry.body.replace(/^\s*#\s+[^\n]*\n?/, '').replace(/%% wendaflow-answer [a-f\d-]+ %%/gi, '')), [entry.body]);
  if (!parts.some(p => p.source.trim())) return <p className="wendaflow-muted">双击编辑笔记</p>;
  return parts.map((part, i) => part.type === 'diagram' ? <Diagram key={i} {...part} detach={detach} standalone={standalone}/>
    : part.type === 'code' ? <pre key={i}><code className="wendaflow-code">{part.source}</code></pre>
    : <NativeText key={i + '-' + revision} app={app} source={part.source} path={entry.path} detach={detach}/>);
}

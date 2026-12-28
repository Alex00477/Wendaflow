import { isId, safeName } from './document.mjs';

export const STATES = ['尚未理解', '已理解', '暂时搁置'];
export const STATE_COLORS = ['🔴', '🟢', '⚪'];
export const stateFromWeb = value => ({ understood: STATES[1], later: STATES[2] })[value] || STATES[0];
const header = /^(?:\uFEFF)?---[ \t]*\r?\n([\s\S]*?)(^---[ \t]*\r?$|^\.\.\.[ \t]*\r?$)\n?/m;
const scalar = /^(["']?)(wf-id|理解程度|title)\1\s*:[ \t]*(.*)$/;

// Split comments only outside YAML quotes. A # in a quoted title belongs
// to the value. Keep indentation and comments byte-for-byte where possible.
function scalarParts(raw) {
  const value = raw.trimStart(), quote = value[0];
  if (quote === '"' || quote === "'") {
    for (let i = 1; i < value.length; i++) {
      if (quote === '"' && value[i] === '\\') { i++; continue; }
      if (value[i] !== quote) continue;
      if (quote === "'" && value[i + 1] === "'") { i++; continue; }
      const tail = value.slice(i + 1);
      return { value: value.slice(1, i), comment: tail, unsafe: !/^\s*(?:#.*)?$/.test(tail) };
    }
    return { value: '', comment: '', unsafe: true };
  }
  const comment = raw.match(/\s+#.*$/)?.[0] || '';
  return { value: raw.slice(0, raw.length - comment.length).trim(), comment, unsafe: false };
}

export function noteInfo(raw, fallback = '') {
  const front = header.exec(raw);
  const hasHeader = front?.index === 0;
  const body = hasHeader ? raw.slice(front[0].length) : raw;
  const rows = hasHeader ? front[1].split(/\r?\n/) : [];
  const values = {}, duplicate = new Set();
  for (const line of rows) {
    const match = line.match(scalar);
    if (!match) continue;
    const key = match[2];
    if (Object.hasOwn(values, key)) duplicate.add(key);
    values[key] = scalarParts(match[3]).value;
  }
  const id = values['wf-id'];
  return { id: isId(id) && !duplicate.has('wf-id') ? id : null, body, front: hasHeader ? front[0] : '',
    title: values.title || body.match(/^#[ \t]+(.+?)\s*$/m)?.[1] || fallback,
    state: values['理解程度'] || STATES[0], duplicate };
}

export function setProperty(raw, key, value) {
  if (!(key === 'wf-id' && isId(value)) && !(key === '理解程度' && STATES.includes(value))) throw Error('属性值无效。');
  const { front, body, duplicate } = noteInfo(raw);
  if (duplicate.has(key)) throw Error('同名属性出现多次，请先在原生编辑器整理。');
  const nl = raw.includes('\r\n') ? '\r\n' : '\n';
  if (!front) {
    if (/^\uFEFF?---/.test(raw)) throw Error('属性区未闭合，请先修复笔记。');
    return ['---', key + ': ' + value, '---', raw].join(nl);
  }
  const lines = front.split(/(?<=\n)/).map(s => s.match(/^(.*?)(\r?\n)?$/)).map(m => ({ text: m[1], ending: m[2] || '' }));
  const index = lines.findIndex(line => line.text.match(scalar)?.[2] === key);
  if (index < 0) lines.splice(1, 0, { text: key + ': ' + value, ending: nl });
  else {
    const line = lines[index].text, before = line.slice(0, line.indexOf(':') + 1), old = line.slice(before.length);
    const { comment, unsafe } = scalarParts(old);
    if (unsafe || /^\s*[>|[{&*!]/.test(old) || /^\s+\S/.test(lines[index + 1]?.text || '')) throw Error('属性不是单行值，请在原生编辑器修改。');
    lines[index].text = before + ' ' + value + comment;
  }
  return lines.map(line => line.text + line.ending).join('') + body;
}

export function makeNote(id, type, title, content = '', state = STATES[0]) {
  if (!isId(id)) throw Error('笔记标识无效。');
  const lines = ['---', 'wf-id: ' + id];
  if (type === 'conversation') lines.push('理解程度: ' + (STATES.includes(state) ? state : STATES[0]));
  lines.push('---', '# ' + (String(title || '').replace(/[\r\n]+/g, ' ').trim() || '空白卡片'), '');
  if (content) lines.push(content, '');
  return lines.join('\n');
}

export const firstTitle = (prompt, type) => safeName(prompt, type === 'diagram' ? '独立图表' : type === 'thought' ? '文本节点' : '空白问题');
export const marker = requestId => '%% wendaflow-answer ' + requestId + ' %%';
export function appendAnswer(raw, pending) {
  if (noteInfo(raw).id !== pending.noteId) throw Error('笔记标识已变化，未追加回答。');
  const flag = marker(pending.id);
  if (raw.includes(flag)) return raw;
  const nl = raw.includes('\r\n') ? '\r\n' : '\n';
  const joiner = raw.endsWith(nl + nl) ? '' : raw.endsWith(nl) ? nl : nl + nl;
  const section = ['## 问题', pending.question, '', '## 回答', pending.answer, '', flag, ''].join('\n');
  return raw + joiner + section.replace(/\r?\n/g, nl);
}

// A minimal edit keeps the active CodeMirror document's selection, undo history
// and any concurrent changes outside the modified range intact.
export function textEdit(before, after) {
  let start = 0, end = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  while (end < before.length - start && end < after.length - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  return { start, end: before.length - end, text: after.slice(start, after.length - end) };
}

export function wikiLinks(raw) {
  return [...raw.matchAll(/\[\[([^\]|#\n]+)(?:[^\]\n]*)\]\]/g)].map(m => m[1].trim());
}
export const fileStem = p => p.split('/').at(-1).replace(/\.md$/i, '');
export const tags = raw => new Set([...raw.matchAll(/(?:^|\s)#([\p{L}\p{N}_\-/]+)/gu)].map(match => match[1].toLowerCase()));

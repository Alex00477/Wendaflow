import http from 'node:http';
import https from 'node:https';
import { safeName } from './document.mjs';

const endpoints = { chat: '/chat/completions', responses: '/responses', anthropic: '/messages' };
export function endpoint({ protocol, address }) {
  if (!Object.hasOwn(endpoints, protocol)) throw Error('请选择摘要协议。');
  const url = new URL(address);
  if (url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' ||
    url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw Error('请使用 HTTPS 地址，勿在地址中包含密钥或参数。');
  const base = url.pathname.replace(/\/+$/, '') || '/v1';
  url.pathname = base.endsWith(endpoints[protocol]) ? base : base + endpoints[protocol];
  return url;
}

function post(url, headers, body) {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers },
      signal: AbortSignal.timeout(6500) }, response => {
      if (response.statusCode !== 200) { response.destroy(); reject(Error()); return; }
      let data = '';
      response.setEncoding('utf8').on('error', reject).on('data', part => {
        data += part;
        if (data.length > 131072) { response.destroy(); reject(Error()); }
      }).on('end', () => {
        try { resolve(JSON.parse(data)); } catch { reject(Error()); }
      });
    });
    request.on('error', reject).end(JSON.stringify(body));
  });
}

export function shortText(value, fallback = '空白问题') {
  return safeName(Array.from(String(value).trim().replace(/\s+/g, ' ')).slice(0, 24).join(''), fallback);
}
// Earlier files may have only a heading or a filename. Never put a board
// prefix back in the visible title, even while the note is unavailable.
export function displayTitle(node, entry) {
  if (node.type === 'group') return node.label;
  if (node.summary) return node.summary;
  const stem = node.path.split('/').at(-1).replace(/\.md$/i, '');
  const title = entry?.title || stem;
  return shortText(title.replace(/^.+? - (?:0|[1-9]\d*(?:-\d+)*) - /, ''), node.type === 'thought' ? '文本节点' : '空白问题');
}
export async function summarize(question, config, storage) {
  const local = shortText(question);
  if (config?.enabled !== true || !question.trim()) return local;
  try {
    const { protocol, model, secret } = config;
    const url = endpoint(config);
    if (!model?.trim() || config.target !== url.href) return local;
    const key = secret && /^wendaflow-[a-f0-9-]+$/.test(secret) ? storage?.getSecret(secret) : '';
    if (secret && !key) return local;
    const instruction = '将问题概括成一个不超过十八字的标题，只输出标题。';
    const content = Array.from(question.trim()).slice(0, 512).join('');
    const messages = [{ role: 'user', content }];
    const anthropic = protocol === 'anthropic';
    const headers = anthropic ? { 'anthropic-version': '2023-06-01', ...(key && { 'x-api-key': key }) } :
      key ? { Authorization: 'Bearer ' + key } : {};
    const body = anthropic ? { model, messages, system: instruction, max_tokens: 100 } : protocol === 'responses' ?
      { model, instructions: instruction, input: content, store: false } :
      { model, messages: [{ role: 'system', content: instruction }, ...messages] };
    const result = await post(url, headers, body);
    const title = anthropic ? result.content?.find(p => p.type === 'text')?.text : protocol === 'chat' ?
      result.choices?.[0]?.message?.content : result.output_text || result.output?.flatMap(p => p.content || []).find(p => p.type === 'output_text')?.text;
    return typeof title === 'string' && title.trim() && !(key && title.includes(key)) ? shortText(title, local) : local;
  } catch { return local; }
}

export function cardName(board, route, summary) {
  const title = [board, route, summary].join(' - ');
  // Reserve space for collision suffixes and .md within a Windows filename.
  if (title.length > 242) throw Error('笔记名过长，请缩短画布名称或分支路径。');
  return safeName(title, '空白问题', 242);
}

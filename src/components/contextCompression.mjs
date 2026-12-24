export const CONTEXT_TEXT_LIMIT = 40_000;
export const CONTEXT_NODE_TEXT_LIMIT = 5_000;
export const CONTEXT_COMPRESSION_STORAGE_KEY = 'wendaflow-context-compression';
export const DEFAULT_CONTEXT_COMPRESSION_SETTINGS = Object.freeze({ enabled: true, modelValue: '' });

export function normalizeContextCompressionSettings(value = {}) {
  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : DEFAULT_CONTEXT_COMPRESSION_SETTINGS.enabled,
    modelValue: typeof value.modelValue === 'string' ? value.modelValue : '',
  };
}

export function loadContextCompressionSettings(storage) {
  try {
    return normalizeContextCompressionSettings(JSON.parse(storage?.getItem(CONTEXT_COMPRESSION_STORAGE_KEY) || '{}'));
  } catch {
    return { ...DEFAULT_CONTEXT_COMPRESSION_SETTINGS };
  }
}

export function characterCount(value) {
  return Array.from(String(value || '')).length;
}

export function hardTruncate(value, limit, label = '内容') {
  const text = String(value || '');
  const chars = Array.from(text);
  if (chars.length <= limit) return { text, truncated: false };
  const marker = `\n[${label}已硬截断]`;
  const markerLength = characterCount(marker);
  if (limit <= markerLength) return { text: chars.slice(0, Math.max(0, limit)).join(''), truncated: true };
  return { text: `${chars.slice(0, limit - markerLength).join('')}${marker}`, truncated: true };
}

export function nodeContextText(node) {
  const parts = [];
  if (node?.prompt) parts.push(`用户问题：${node.prompt}`);
  const idea = node?.type === 'thought' && !node.content ? node.title : node?.content;
  if (idea) {
    const norm = (value) => String(value || '').trim().replace(/\s+/g, ' ');
    const heading = node.type === 'thought' && node.content && node.title && norm(node.title) !== norm(node.content) ? `${node.title}\n` : '';
    parts.push(node.type === 'thought' ? `用户想法 / 背景：${heading}${idea}` : `此前回答：${idea}`);
  }
  for (const attachment of node?.attachments || []) {
    if (attachment?.text) parts.push(`附件「${attachment.name || '未命名'}」的内容：\n${attachment.text}`);
  }
  const heldAttachments = (node?.attachments || []).filter((attachment) => !attachment?.text && !(attachment?.dataUrl?.startsWith('data:image/') && (attachment.size || 0) <= 6 * 1024 * 1024));
  if (heldAttachments.length) parts.push(`历史附件索引（未随本轮重复上传）：${heldAttachments.map((attachment) => attachment.name).join('、')}`);
  return parts.join('\n');
}

export function contextSourceFingerprint(text) {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (const char of String(text || '')) {
    const code = char.codePointAt(0);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ (code + 0x9e3779b9), 0x85ebca6b) >>> 0;
  }
  return first.toString(16).padStart(8, '0') + second.toString(16).padStart(8, '0');
}

export function contextCompressionModelKey(modelValue, cloudProfile, localProfile) {
  return JSON.stringify({
    value: modelValue || '',
    model: cloudProfile?.model || localProfile?.model || '',
    endpoint: cloudProfile?.endpoint || localProfile?.endpoint || '',
    format: cloudProfile?.format || 'ollama',
    managedProvider: cloudProfile?.managedProvider || '',
  });
}

export function findSavedContextCompression(node, modelKey) {
  const sourceHash = contextSourceFingerprint(nodeContextText(node));
  return (node?.contextCompactions || []).find((item) => item?.sourceHash === sourceHash && item?.modelKey === modelKey && typeof item.text === 'string' && item.text.trim() && characterCount(item.text) <= CONTEXT_NODE_TEXT_LIMIT) || null;
}

export function makeContextCompressionRecord(node, modelKey, modelValue, text, createdAt = new Date().toISOString()) {
  return { sourceHash: contextSourceFingerprint(nodeContextText(node)), modelKey, modelValue: modelValue || '', text: String(text || ''), createdAt };
}

export async function compressContextEntries(entries, { enabled = true, modelKey = '', cache, compress, maxChars = CONTEXT_NODE_TEXT_LIMIT } = {}) {
  const compressedContents = new Map();
  const compressedIds = [];
  const failedIds = [];
  const attemptedIds = [];
  if (!enabled || typeof compress !== 'function') return { compressedContents, compressedIds, failedIds, attemptedIds };

  for (const entry of entries || []) {
    const node = entry?.node || entry;
    if (!node?.id) continue;
    const source = nodeContextText(node);
    if (characterCount(source) <= maxChars) continue;
    attemptedIds.push(node.id);
    const cacheKey = JSON.stringify([node.id, modelKey, source]);
    let pending = cache?.get(cacheKey);
    if (!pending) {
      pending = Promise.resolve().then(() => compress(source, node)).then((value) => {
        const text = String(value || '').trim();
        if (!text) throw new Error('压缩模型未返回摘要');
        return text;
      });
      cache?.set(cacheKey, pending);
    }
    try {
      const text = await pending;
      compressedContents.set(node.id, text);
      if (characterCount(text) <= maxChars) compressedIds.push(node.id);
      else {
        failedIds.push(node.id);
        if (cache?.get(cacheKey) === pending) cache.delete(cacheKey);
      }
    } catch (error) {
      if (cache?.get(cacheKey) === pending) cache.delete(cacheKey);
      if (error?.name === 'AbortError') throw error;
      failedIds.push(node.id);
    }
  }
  return { compressedContents, compressedIds, failedIds, attemptedIds };
}

export const CONTEXT_PROMPTS_STORAGE_KEY = 'wendaflow-context-prompts';
export const CONTEXT_PROMPT_SELECTION_STORAGE_KEY = 'wendaflow-context-prompt-selection';

export const DEFAULT_CONTEXT_PROMPTS = Object.freeze([
  Object.freeze({ id: 'clear-explanation', name: 'Clear explanation', content: 'Explain the answer clearly and directly. Define specialized terms when they first appear.' }),
  Object.freeze({ id: 'critical-review', name: 'Critical review', content: 'Evaluate the context carefully. Identify assumptions, evidence gaps, and plausible alternatives before reaching a conclusion.' }),
  Object.freeze({ id: 'actionable-plan', name: 'Actionable plan', content: 'Turn the context into a practical plan. Prioritize the next steps and make each step specific and verifiable.' }),
]);

function uniqueId(candidate, usedIds, index) {
  const base = typeof candidate === 'string' && candidate.trim() ? candidate.trim() : `context-prompt-${index + 1}`;
  let id = base;
  let suffix = 2;
  while (usedIds.has(id)) id = `${base}-${suffix++}`;
  usedIds.add(id);
  return id;
}

function normalizeItem(item, usedIds, index, parentId = null) {
  const id = uniqueId(item?.id, usedIds, index);
  const type = item?.type === 'group' || Array.isArray(item?.children) ? 'group' : 'prompt';
  const result = {
    id,
    type,
    name: typeof item?.name === 'string' ? item.name : '',
    parentId: typeof item?.parentId === 'string' ? item.parentId : parentId,
  };
  if (type === 'group') result.children = (Array.isArray(item.children) ? item.children : []).filter(Boolean).map((child, childIndex) => normalizeItem(child, usedIds, childIndex, id));
  else return { id, name: result.name, content: typeof item?.content === 'string' ? item.content : '' };
  return result;
}

export function normalizeContextPrompts(value) {
  const source = Array.isArray(value) ? value : DEFAULT_CONTEXT_PROMPTS;
  const usedIds = new Set();
  return source.filter((item) => item && typeof item === 'object').map((item, index) => normalizeItem(item, usedIds, index));
}

export function flattenContextPrompts(items, output = []) {
  for (const item of items || []) {
    if (item?.type === 'group') flattenContextPrompts(item.children, output);
    else if (item?.id) output.push(item);
  }
  return output;
}

export function loadContextPrompts(storage) {
  try {
    const saved = storage?.getItem(CONTEXT_PROMPTS_STORAGE_KEY);
    return saved === null || saved === undefined ? normalizeContextPrompts(DEFAULT_CONTEXT_PROMPTS) : normalizeContextPrompts(JSON.parse(saved));
  } catch { return normalizeContextPrompts(DEFAULT_CONTEXT_PROMPTS); }
}

export function loadContextPromptSelection(storage) {
  try {
    const value = JSON.parse(storage?.getItem(CONTEXT_PROMPT_SELECTION_STORAGE_KEY) || '[]');
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [];
  } catch { return []; }
}

export function snapshotContextPrompts(prompts, selectedIds) {
  const wanted = new Set(Array.isArray(selectedIds) ? selectedIds : selectedIds ? [selectedIds] : []);
  return flattenContextPrompts(prompts).filter((prompt) => wanted.has(prompt.id)).map(({ id, name, content }) => ({ id, name, content }));
}

export function snapshotContextPrompt(prompts, selectedId) {
  return snapshotContextPrompts(prompts, selectedId ? [selectedId] : [])[0] || null;
}

export const CONTEXT_PROMPTS_STORAGE_KEY = 'wendaflow-context-prompts';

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

export function normalizeContextPrompts(value) {
  if (!Array.isArray(value)) return DEFAULT_CONTEXT_PROMPTS.map((prompt) => ({ ...prompt }));
  const usedIds = new Set();
  return value
    .filter((prompt) => prompt && typeof prompt === 'object')
    .map((prompt, index) => ({
      id: uniqueId(prompt.id, usedIds, index),
      name: typeof prompt.name === 'string' ? prompt.name : '',
      content: typeof prompt.content === 'string' ? prompt.content : '',
    }));
}

export function loadContextPrompts(storage) {
  try {
    const saved = storage?.getItem(CONTEXT_PROMPTS_STORAGE_KEY);
    return saved === null || saved === undefined
      ? DEFAULT_CONTEXT_PROMPTS.map((prompt) => ({ ...prompt }))
      : normalizeContextPrompts(JSON.parse(saved));
  } catch {
    return DEFAULT_CONTEXT_PROMPTS.map((prompt) => ({ ...prompt }));
  }
}

export function snapshotContextPrompt(prompts, selectedId) {
  const selected = prompts.find((prompt) => prompt.id === selectedId);
  return selected ? { id: selected.id, name: selected.name, content: selected.content } : null;
}

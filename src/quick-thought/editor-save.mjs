export function ideaSaveStatus(editorValue, node, saveState) {
  if (saveState === 'saving') return 'saving';
  const nodeValue = node.content || (node.attachments?.some((item) => item.name === node.title) ? '' : node.title) || '';
  if (editorValue.trim() !== nodeValue) return 'unsaved';
  if (saveState === 'failed') return 'failed';
  if (saveState === 'saved') return 'saved';
  return 'unsaved';
}

export function handleIdeaSaveShortcut(event, onSave, saveState) {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return false;
  event.preventDefault();
  event.stopPropagation();
  if (saveState !== 'saving') onSave?.();
  return true;
}

import React from 'react';
import { Button, Field, Page } from './settings/ui.jsx';

export function ContextPromptSettingsPanel({ prompts, onChange, tr }) {
  function update(id, patch) {
    onChange(prompts.map((prompt) => prompt.id === id ? { ...prompt, ...patch } : prompt));
  }

  function addPrompt() {
    const id = globalThis.crypto?.randomUUID?.() || `context-prompt-${Date.now()}-${prompts.length}`;
    onChange([...prompts, { id, name: tr('新提示词', 'New prompt'), content: '' }]);
  }

  return (
    <Page
      title={tr('上下文提示词', 'Context prompts')}
      description={tr('创建可在上下文组装中选择的提示词。空选择不会添加额外内容。', 'Create prompts to select during context assembly. No selection adds no extra text.')}
    >
      <div className="sx-group">
        <div className="sx-group-head">
          <div><strong>{tr('可用提示词', 'Available prompts')}</strong></div>
          <Button kind="primary" onClick={addPrompt}>{tr('添加提示词', 'Add prompt')}</Button>
        </div>
        <div className="sx-group-body">
          {prompts.map((prompt) => (
            <article className="sx-group" key={prompt.id}>
              <div className="sx-group-head">
                <Field label={tr('名称', 'Name')}>
                  <input className="sx-input" value={prompt.name} onChange={(event) => update(prompt.id, { name: event.target.value })} />
                </Field>
                <Button onClick={() => onChange(prompts.filter((item) => item.id !== prompt.id))}>{tr('删除', 'Delete')}</Button>
              </div>
              <Field label={tr('提示词内容', 'Prompt content')}>
                <textarea className="sx-input" rows={5} value={prompt.content} onChange={(event) => update(prompt.id, { content: event.target.value })} />
              </Field>
            </article>
          ))}
          {!prompts.length && <p>{tr('尚无提示词。', 'No prompts configured.')}</p>}
        </div>
      </div>
    </Page>
  );
}

import React from 'react';
import { characterCount, CONTEXT_NODE_TEXT_LIMIT, findSavedContextCompression, nodeContextText } from './contextCompression.mjs';

export function ContextAssemblyList({ entries = [], excludedIds = new Set(), onToggleNode, onClear, onReset, versionSelections = {}, onVersionChange, compressionEnabled = true, compressionModelKey = '', tr }) {
  const recentFirst = [...entries].reverse();
  const selectedCount = entries.length - entries.filter(({ node }) => excludedIds.has(node.id)).length;
  return (
    <div className="context-assembly-list">
      <div className="context-assembly-actions">
        <span>{tr('从新到旧 · 已选 ', 'Newest first · Selected ') + selectedCount + '/' + entries.length}</span>
        <button type="button" onClick={onClear}>{tr('清空', 'Clear all')}</button>
        <button type="button" onClick={onReset}>{tr('恢复默认', 'Restore defaults')}</button>
      </div>
      {recentFirst.map(({ node, relation }, index) => {
        const excluded = excludedIds.has(node.id);
        const long = characterCount(nodeContextText(node)) > CONTEXT_NODE_TEXT_LIMIT;
        const canChooseVersion = compressionEnabled && long;
        const saved = canChooseVersion ? findSavedContextCompression(node, compressionModelKey) : null;
        const version = versionSelections[node.id] || 'compressed';
        const relationLabel = relation === 'merge'
          ? tr('合并上下文', 'Merged context')
          : relation === 'reference'
            ? tr('引用上下文', 'Referenced context')
            : node.type === 'thought' ? tr('想法背景', 'Idea background') : tr('继承上下文', 'Inherited context');
        return (
          <article key={node.id} className={'context-assembly-item' + (excluded ? ' excluded' : '')}>
            <label className="context-assembly-node">
              <input type="checkbox" checked={!excluded} onChange={() => onToggleNode?.(node.id)} />
              <i>{index + 1}</i>
              <span className="context-assembly-title"><strong title={node.title}>{node.title || tr('历史节点', 'History node')}</strong><small>{relationLabel} · {node.type === 'thought' ? tr('想法', 'Idea') : tr('对话', 'Conversation')}</small></span>
              {(node.attachments || []).length > 0 && <em>{tr('{0} 个附件', '{0} attachments').replace('{0}', String(node.attachments.length))}</em>}
            </label>
            {canChooseVersion && (
              <fieldset className="context-version-choice" disabled={excluded}>
                <legend>{tr('本节点使用', 'Use for this node')}</legend>
                <label><input type="radio" name={'context-version-' + node.id} checked={version === 'compressed'} onChange={() => onVersionChange?.(node.id, 'compressed')} /><span>{saved ? tr('压缩版 · 已生成', 'Compressed · ready') : tr('压缩版 · 发送前生成', 'Compressed · generated before sending')}</span></label>
                <label><input type="radio" name={'context-version-' + node.id} checked={version === 'original'} onChange={() => onVersionChange?.(node.id, 'original')} /><span>{tr('原始信息', 'Original text')}</span></label>
              </fieldset>
            )}
          </article>
        );
      })}
    </div>
  );
}

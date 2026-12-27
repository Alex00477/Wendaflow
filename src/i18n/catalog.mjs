import conversationTree from './conversation-tree.mjs';
import common from './common.mjs';
import actions from './actions.mjs';
import settings from './settings.mjs';
import workflow from './workflow.mjs';
import contextPromptTranslations from './context-prompts.mjs';
import comfyui from '../plugins/comfyui/i18n.mjs';
import aiControl from '../plugins/ai-control/i18n.mjs';
import debate from '../plugins/debate/i18n.mjs';
import vaultBridge from '../plugins/vault-bridge/i18n.mjs';
import { locales, compileTemplate, formatTemplate, applyLocaleAliases, localizeKnown, translate } from './core.mjs';
import sourceIndex from './source-index.json' with { type: 'json' };

export { locales, compileTemplate, formatTemplate, localizeKnown, translate };

export function buildCatalog(copy, phrases, complete, extras = []) {
  const catalog = Object.fromEntries(locales.map(locale => [locale, {}]));
  for (const locale of locales) {
    for (const [key, value] of Object.entries(copy[locale] || {})) if (copy.en[key]) catalog[locale][copy.en[key]] = value;
    Object.assign(catalog[locale], phrases[locale], complete[locale]);
  }
  for (const section of [common, actions, settings, workflow, conversationTree, contextPromptTranslations, comfyui, aiControl, debate, vaultBridge, ...extras]) {
    for (const line of section.split('\n').filter(line => line.trim())) {
      const row = line.split('|');
      if (row.length !== locales.length + 1 || row.some(value => !value.trim())) throw new Error(`Invalid localization row: ${row[0]}`);
      locales.forEach((locale, index) => { catalog[locale][row[0]] = row[index + 1]; });
    }
  }
  for (const locale of locales) applyLocaleAliases(catalog[locale]);
  // Newly added interface phrases fall back to their English key until a locale pack supplies a translation.
  const englishKeys = new Set([...Object.keys(copy.en || {}), ...sourceIndex.map(([, english]) => english), 'Newest first \u00b7 Selected ', 'History node', 'Conversation', 'Use for this node', 'Compressed \u00b7 ready', 'Compressed \u00b7 generated before sending', 'Original text', 'Generated SVG diagram', 'View SVG source', 'Generated Mermaid diagram', 'View Mermaid source', 'Compressing oversized history context\u2026', 'Compression model is unavailable', 'The selected compressed context could not be prepared, so the request was not sent. Retry or switch those nodes to original text.', 'Context compression failed. Retry or choose original text in Context assembly.', 'Hard truncation affected {0} context nodes; some content was not sent. Exclude nodes or choose compressed versions in Context assembly.', 'Diagram added to canvas', 'Context assembly', 'Select nodes to include; long nodes can use original or compressed text']);
  for (const locale of locales) for (const key of englishKeys) if (!catalog[locale][key]) catalog[locale][key] = key;
  return catalog;
}

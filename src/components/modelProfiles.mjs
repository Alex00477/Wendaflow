// Model profile persistence and lookup helpers.
// Kept separate from main.jsx so storage edge cases can be unit-tested directly.

export const DEFAULT_OLLAMA = {
  id: 'local-default',
  name: 'Qwen',
  endpoint: 'http://127.0.0.1:11434',
  model: 'qwen2.5:7b',
};

export const DEFAULT_CLOUD = {
  id: 'cloud-default',
  name: 'OpenAI',
  format: 'responses',
  endpoint: 'https://api.openai.com/v1',
  model: 'gpt-5.4',
  apiKey: '',
  useLocalProxy: true,
  chatOptions: { thinking: false, reasoning: 'none', temperature: 0.7 },
};

function readJson(storage, key) {
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function migrateCCSwitchProfile(profile) {
  if (!isPlainObject(profile) || profile.managedProvider) return profile;
  let url;
  try { url = new URL(String(profile.endpoint || '')); } catch { return profile; }
  const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  const name = String(profile.name || '').toLowerCase();
  if (!isLoopback || url.port !== '15721' || !name.includes('ccswitch')) return profile;
  if (profile.format === 'anthropic' && name.includes('claude') && /\/claude-desktop\/?$/i.test(url.pathname)) {
    return { ...profile, endpoint: `${url.origin}${url.pathname.replace(/\/+$/, '')}/v1`, model: '', apiKey: '', authMode: 'bearer', managedProvider: 'ccswitch-claude' };
  }
  if (profile.format === 'responses' && /\/v1\/?$/i.test(url.pathname)
    && ((name.includes('ccswitch') && name.includes('codex')) || profile.apiKey === 'PROXY_MANAGED')) {
    // Older saved connections may have an empty API key and no managedProvider
    // marker. Recognize them by their loopback gateway and label so startup
    // discovery can replace the single placeholder with the active model list.
    return { ...profile, endpoint: `${url.origin}${url.pathname.replace(/\/+$/, '')}`, apiKey: 'PROXY_MANAGED', authMode: 'api-key', managedProvider: 'ccswitch-codex', useLocalProxy: true };
  }
  return profile;
}

export function buildCCSwitchModelProfiles(existingProfiles, result, provider, defaultName) {
  const oldByModel = new Map((Array.isArray(existingProfiles) ? existingProfiles : [])
    .filter((profile) => profile?.managedProvider === provider)
    .map((profile) => [profile.model, profile]));
  return (Array.isArray(result?.models) ? result.models : []).map(({ id: modelId, label }) => {
    const old = oldByModel.get(modelId);
    const suffix = encodeURIComponent(modelId).replace(/%/g, '_');
    // Keep the catalog's provider suffix intact; only shorten GPT model names.
    const nativeLabel = String(label || modelId).trim().replace(/API[-\s]*(\d+)/gi, 'API $1');
    const name = nativeLabel.replace(/^gpt-([^（(]+)/i, (_, modelName) =>
      modelName.trim().split('-').filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' '));
    const oldName = String(old?.name || '').trim();
    const generatedName = !oldName || oldName === defaultName || oldName.startsWith(defaultName + ' ·');
    const displayName = provider === 'ccswitch-codex'
      ? (generatedName ? name : old.name)
      : (old?.name || (label && label !== modelId ? defaultName + ' · ' + label : defaultName));
    return {
      ...(old || {}),
      id: old?.id || `ccswitch-${provider}-${suffix}`,
      name: displayName,
      format: result.format, endpoint: result.endpoint, model: modelId,
      apiKey: provider === 'ccswitch-codex' ? 'PROXY_MANAGED' : '',
      authMode: provider === 'ccswitch-claude' ? 'bearer' : 'api-key',
      managedProvider: provider, useLocalProxy: true,
      chatOptions: old?.chatOptions || { thinking: false, reasoning: 'none', temperature: 0.7 },
    };
  });
}

/**
 * Load saved local (Ollama) model profiles.
 * - Any saved Array (including `[]` after the user deletes the last local model)
 *   is honored verbatim so deleted models never reappear on reload.
 * - On first run (no `branchspace-local-profiles` key), only migrate legacy
 *   `branchspace-ollama` if it actually exists; never inject a phantom
 *   unconfigured `Qwen / qwen2.5:7b` tile.
 */
export function loadLocalProfiles(storage) {
  const saved = readJson(storage, 'branchspace-local-profiles');
  if (Array.isArray(saved)) return saved;
  const legacy = readJson(storage, 'branchspace-ollama');
  if (isPlainObject(legacy)) return [{ ...DEFAULT_OLLAMA, ...legacy }];
  return [];
}

/**
 * Load saved cloud model profiles.
 * - Any saved Array (including `[]` after the user deletes the last cloud model)
 *   is honored verbatim so deleted models never reappear on reload.
 * - Falls back to legacy `sessionStorage` and `branchspace-cloud` only as a
 *   one-time migration before `branchspace-cloud-profiles` has ever been saved.
 */
export function loadCloudProfiles(storage, legacySessionStorage = null) {
  const saved = readJson(storage, 'branchspace-cloud-profiles')
    ?? readJson(legacySessionStorage, 'branchspace-cloud-profiles');
  if (Array.isArray(saved)) return saved.map(migrateCCSwitchProfile);
  const legacy = readJson(storage, 'branchspace-cloud')
    ?? readJson(legacySessionStorage, 'branchspace-cloud');
  if (isPlainObject(legacy)) return [migrateCCSwitchProfile({ ...DEFAULT_CLOUD, ...legacy })];
  return [DEFAULT_CLOUD];
}

/**
 * Pick the initial chat model key from the saved default and available profiles.
 * Returns `''` safely when both profile lists are empty.
 */
export function resolveInitialChatModel(savedDefault, cloudProfiles = [], localProfiles = []) {
  const saved = String(savedDefault || '');
  const known = saved.startsWith('cloud:')
    ? cloudProfiles.some((profile) => `cloud:${profile.id}` === saved)
    : saved.startsWith('local:')
      ? localProfiles.some((profile) => `local:${profile.id}` === saved)
      : false;
  if (known) return saved;
  if (cloudProfiles[0]) return `cloud:${cloudProfiles[0].id}`;
  if (localProfiles[0]) return `local:${localProfiles[0].id}`;
  return '';
}

/**
 * Resolve a `cloud:<id>` or `local:<id>` selector to its profile without
 * silently falling back to an unconfigured default Ollama profile.
 */
export function resolveModelProfile(modelValue, cloudProfiles = [], localProfiles = []) {
  const value = String(modelValue || '');
  if (value.startsWith('cloud:')) {
    return { cloud: cloudProfiles.find((item) => item.id === value.slice(6)) || null, local: null };
  }
  if (value.startsWith('local:')) {
    return { cloud: null, local: localProfiles.find((item) => item.id === value.slice(6)) || null };
  }
  return { cloud: null, local: null };
}

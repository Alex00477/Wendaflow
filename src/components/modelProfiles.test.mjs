import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CLOUD,
  DEFAULT_OLLAMA,
  buildCCSwitchModelProfiles,
  loadCloudProfiles,
  loadLocalProfiles,
  resolveInitialChatModel,
  resolveModelProfile,
} from './modelProfiles.mjs';

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
  };
}

test('loadLocalProfiles keeps an explicitly saved empty list instead of resurrecting Qwen', () => {
  const storage = makeStorage({ 'branchspace-local-profiles': '[]' });
  assert.deepEqual(loadLocalProfiles(storage), []);
});

test('loadLocalProfiles starts empty on a fresh install without spawning a phantom Qwen tile', () => {
  const storage = makeStorage();
  assert.deepEqual(loadLocalProfiles(storage), []);
});

test('loadLocalProfiles migrates legacy branchspace-ollama when present', () => {
  const storage = makeStorage({
    'branchspace-ollama': JSON.stringify({ endpoint: 'http://127.0.0.1:11434', model: 'llama3.2' }),
  });
  assert.deepEqual(loadLocalProfiles(storage), [{ ...DEFAULT_OLLAMA, model: 'llama3.2' }]);
});

test('loadLocalProfiles ignores legacy branchspace-ollama once profiles have been explicitly cleared', () => {
  const storage = makeStorage({
    'branchspace-local-profiles': '[]',
    'branchspace-ollama': JSON.stringify({ model: 'llama3.2' }),
  });
  assert.deepEqual(loadLocalProfiles(storage), []);
});

test('loadLocalProfiles handles invalid JSON without resurrecting default Qwen', () => {
  const storage = makeStorage({ 'branchspace-local-profiles': '{broken' });
  assert.deepEqual(loadLocalProfiles(storage), []);
});

test('loadCloudProfiles keeps an explicitly saved empty list instead of resurrecting OpenAI', () => {
  const storage = makeStorage({ 'branchspace-cloud-profiles': '[]' });
  assert.deepEqual(loadCloudProfiles(storage), []);
});

test('loadCloudProfiles respects empty list migrated from legacy sessionStorage', () => {
  const local = makeStorage();
  const session = makeStorage({ 'branchspace-cloud-profiles': '[]' });
  assert.deepEqual(loadCloudProfiles(local, session), []);
});

test('loadCloudProfiles falls back to DEFAULT_CLOUD on a brand-new install', () => {
  assert.deepEqual(loadCloudProfiles(makeStorage()), [DEFAULT_CLOUD]);
});

test('loadCloudProfiles upgrades the old Claude Desktop preset to automatic CCSwitch auth and model discovery', () => {
  const storage = makeStorage({
    'branchspace-cloud-profiles': JSON.stringify([{
      id: 'old-claude', name: 'CCSwitch · Claude Desktop', format: 'anthropic',
      endpoint: 'http://127.0.0.1:15721/claude-desktop', model: 'gemini-4-neon-cc-format', apiKey: '', authMode: 'bearer',
    }]),
  });
  const [profile] = loadCloudProfiles(storage);
  assert.equal(profile.managedProvider, 'ccswitch-claude');
  assert.equal(profile.endpoint, 'http://127.0.0.1:15721/claude-desktop/v1');
  assert.equal(profile.model, '');
  assert.equal(profile.apiKey, '');
});

test('loadCloudProfiles recognizes an old empty-key CCSwitch Codex profile and enables model discovery', () => {
  const storage = makeStorage({
    'branchspace-cloud-profiles': JSON.stringify([{
      id: 'old-codex', name: 'CCSwitch·Codex', format: 'responses',
      endpoint: 'http://127.0.0.1:15721/v1', model: 'CCSwitch Codex', apiKey: '',
    }]),
  });
  const [profile] = loadCloudProfiles(storage);
  assert.equal(profile.managedProvider, 'ccswitch-codex');
  assert.equal(profile.apiKey, 'PROXY_MANAGED');
  assert.equal(profile.useLocalProxy, true);
  assert.equal(profile.model, 'CCSwitch Codex');
});

test('buildCCSwitchModelProfiles imports all aggregate models and keeps existing ids and labels', () => {
  const existing = [{ id: 'stable-id', managedProvider: 'ccswitch-codex', model: 'provider/a', name: 'My A', chatOptions: { temperature: 0.2 } }];
  const profiles = buildCCSwitchModelProfiles(existing, {
    format: 'responses', endpoint: 'http://127.0.0.1:15721/v1',
    models: [{ id: 'provider/a', label: 'A' }, { id: 'provider/b', label: 'B' }],
  }, 'ccswitch-codex', 'CCSwitch · Codex');
  assert.equal(profiles.length, 2);
  assert.equal(profiles[0].id, 'stable-id');
  assert.equal(profiles[0].name, 'My A');
  assert.equal(profiles[0].chatOptions.temperature, 0.2);
  assert.equal(profiles[1].model, 'provider/b');
  assert.equal(profiles[1].apiKey, 'PROXY_MANAGED');
});

test('CCSwitch Codex conversation labels use the native short model and supplier names', () => {
  const profiles = buildCCSwitchModelProfiles([
    { id: 'legacy', managedProvider: 'ccswitch-codex', model: 'gpt-6-Astra', name: 'CCSwitch · Codex · gpt-6-Astra' },
  ], {
    format: 'responses', endpoint: 'http://127.0.0.1:15721/v1',
    models: [
      { id: 'gpt-6-Astra', label: 'gpt-6-astra' },
      { id: 'ccs-openminds/gpt-6.1-sol', label: 'gpt-6.1-sol（OpenMinds 公益站）' },
      { id: 'ccs-xiaoqie/gpt-5.6', label: 'gpt-5.6（小企鹅API--1）' },
    ],
  }, 'ccswitch-codex', 'CCSwitch · Codex');

  assert.deepEqual(profiles.map(({ name }) => name), [
    '6 Astra',
    '6.1 Sol（OpenMinds 公益站）',
    '5.6（小企鹅API 1）',
  ]);
  assert.equal(profiles[1].model, 'ccs-openminds/gpt-6.1-sol');
});

test('resolveInitialChatModel handles empty cloud/local lists without crashing', () => {
  assert.equal(resolveInitialChatModel('', [], []), '');
  assert.equal(resolveInitialChatModel('cloud:missing', [], []), '');
  assert.equal(
    resolveInitialChatModel('cloud:missing', [], [{ id: 'loc-1', name: 'Ollama', model: 'llama3.2' }]),
    'local:loc-1',
  );
  assert.equal(
    resolveInitialChatModel('local:loc-1', [{ id: 'cld-1' }], [{ id: 'loc-1' }]),
    'local:loc-1',
  );
  assert.equal(
    resolveInitialChatModel('local:deleted', [{ id: 'cld-1' }], []),
    'cloud:cld-1',
  );
});

test('resolveModelProfile never silently falls back to an unconfigured local profile', () => {
  const cloud = [{ id: 'c1', name: 'Gemini', model: 'gemini-2.5-flash' }];
  const local = [{ id: 'l1', name: 'Ollama', model: 'llama3.2' }];
  assert.deepEqual(resolveModelProfile('cloud:c1', cloud, local), { cloud: cloud[0], local: null });
  assert.deepEqual(resolveModelProfile('local:l1', cloud, local), { cloud: null, local: local[0] });
  assert.deepEqual(resolveModelProfile('cloud:gone', cloud, local), { cloud: null, local: null });
  assert.deepEqual(resolveModelProfile('local:gone', cloud, local), { cloud: null, local: null });
  assert.deepEqual(resolveModelProfile('', cloud, local), { cloud: null, local: null });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ccswitchClaudeProfilePath, extractCCSwitchCodexModels, loadCCSwitchClaudeActionProfile, loadCCSwitchCodexProfile, parseCCSwitchClaudeProfile } from './ccswitch.mjs';

test('Claude Desktop discovery uses safe route ids and keeps the gateway token private', () => {
  const profile = parseCCSwitchClaudeProfile({
    inferenceProvider: 'gateway',
    inferenceGatewayBaseUrl: 'http://127.0.0.1:15721/claude-desktop',
    inferenceGatewayAuthScheme: 'bearer',
    inferenceGatewayApiKey: 'fixture-token',
    inferenceModels: [
      { name: 'claude-sonnet-5', labelOverride: 'gemini-4-neon-cc-format' },
      { name: 'claude-opus-5', labelOverride: 'gemini-4-neon-cc-format' },
      { name: 'claude-sonnet-5', labelOverride: 'duplicate' },
    ],
  });
  assert.equal(profile.endpoint, 'http://127.0.0.1:15721/claude-desktop/v1');
  assert.equal(profile.authMode, 'bearer');
  assert.equal(profile.apiKey, undefined);
  assert.deepEqual(profile.models, [
    { id: 'claude-sonnet-5', label: 'gemini-4-neon-cc-format' },
    { id: 'claude-opus-5', label: 'gemini-4-neon-cc-format' },
  ]);
  assert.equal(JSON.stringify(profile.models).includes('fixture-token'), false);
});

test('Claude Desktop discovery rejects remote gateways and non-gateway profiles', () => {
  assert.throws(() => parseCCSwitchClaudeProfile({ inferenceProvider: 'gateway', inferenceGatewayBaseUrl: 'https://remote.example/claude-desktop', inferenceGatewayApiKey: 'x', inferenceModels: [{ name: 'claude-sonnet-5' }] }), /必须指向本机/);
  assert.throws(() => parseCCSwitchClaudeProfile({ inferenceProvider: 'provider', inferenceGatewayBaseUrl: 'http://127.0.0.1:15721/claude-desktop', inferenceGatewayApiKey: 'x', inferenceModels: [{ name: 'claude-sonnet-5' }] }), /应用 Claude Desktop 聚合配置/);
});

test('Codex discovery returns unique API model slugs and omits unsupported models', () => {
  assert.deepEqual(extractCCSwitchCodexModels({ models: [
    { slug: 'provider/model-a', display_name: 'Model A' },
    { slug: 'provider/model-a', display_name: 'duplicate' },
    { slug: 'private/model', supported_in_api: false },
    { slug: 'hidden/model', visibility: 'hide' },
    { display_name: 'no-id' },
  ] }), [{ id: 'provider/model-a', label: 'Model A' }]);
});

test('Codex configuration follows the active CCSwitch catalog with TOML single-quoted paths', async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'wendaflow-codex-config-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  await writeFile(path.join(home, 'config.toml'), [
    "model_provider = 'custom'",
    "model = 'ccs/model-a'",
    "model_catalog_json = 'cc-switch-model-catalog.json'",
    '',
    '[model_providers.custom]',
    "base_url = 'http://127.0.0.1:15721/v1'",
    "wire_api = 'responses'",
    "experimental_bearer_token = 'PROXY_MANAGED'",
  ].join('\n'));
  await writeFile(path.join(home, 'cc-switch-model-catalog.json'), JSON.stringify({ models: [
    { slug: 'ccs/model-a', display_name: 'Model A', supported_in_api: true },
    { slug: 'hidden/model', visibility: 'hide', supported_in_api: true },
  ] }));
  const profile = await loadCCSwitchCodexProfile({ env: { CODEX_HOME: home }, home, includeModels: true });
  assert.equal(profile.endpoint, 'http://127.0.0.1:15721/v1');
  assert.deepEqual(profile.models.map((item) => item.id), ['ccs/model-a']);
  assert.equal(profile.source, 'catalog');
});

test('Claude Desktop action profile uses the CCSwitch SQLite gateway token and base URL', async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'wendaflow-ccswitch-action-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const env = { CC_SWITCH_HOME: path.join(home, 'cc-switch') };
  const configDir = ccswitchClaudeProfilePath({ platform: 'win32', env: {}, home });
  await mkdir(configDir, { recursive: true });
  await writeFile(path.join(configDir, '_meta.json'), JSON.stringify({ appliedId: 'fixture-1' }));
  await writeFile(path.join(configDir, 'fixture-1.json'), JSON.stringify({
    inferenceProvider: 'gateway',
    inferenceGatewayBaseUrl: 'http://127.0.0.1:15721/claude-desktop',
    inferenceGatewayAuthScheme: 'bearer',
    inferenceGatewayApiKey: '__sealed__:v1:opaque',
    inferenceModels: [{ name: 'claude-sonnet-5', labelOverride: 'Sonnet route' }],
  }));
  await mkdir(env.CC_SWITCH_HOME, { recursive: true });
  const db = new DatabaseSync(path.join(env.CC_SWITCH_HOME, 'cc-switch.db'));
  try {
    db.exec('create table settings (key text primary key, value text not null)');
    db.prepare('insert into settings (key, value) values (?, ?)').run('claude_desktop_gateway_token', 'gateway-secret');
  } finally { db.close(); }

  const profile = await loadCCSwitchClaudeActionProfile({ platform: 'win32', env, home });
  assert.equal(profile.endpoint, 'http://127.0.0.1:15721/claude-desktop');
  assert.equal(profile.apiKey, 'gateway-secret');
  assert.equal(profile.authMode, 'bearer');
  assert.deepEqual(profile.models, [{ id: 'claude-sonnet-5', label: 'Sonnet route' }]);
});

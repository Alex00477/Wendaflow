import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { parse as parseToml } from 'smol-toml';

export const CCSWITCH_CODEX_ENDPOINT = 'http://127.0.0.1:15721/v1';
export const CCSWITCH_CLAUDE_PROFILE_ID = '00000000-0000-4000-8000-000000157210';

function cleanBaseUrl(value) {
  const url = new URL(String(value || '').trim());
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('CCSwitch Claude Desktop 网关地址必须指向本机');
  }
  if (url.username || url.password || url.search || url.hash) throw new Error('CCSwitch Claude Desktop 网关地址无效');
  const pathname = url.pathname.replace(/\/+$/, '');
  if (!/\/claude-desktop$/i.test(pathname)) throw new Error('当前 Claude Desktop 配置没有启用 CCSwitch 本地网关');
  return `${url.origin}${pathname}`;
}

export function ccswitchClaudeProfilePath({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (env.CLAUDE_DESKTOP_HOME) return path.join(path.resolve(env.CLAUDE_DESKTOP_HOME), 'configLibrary');
  let dataDir;
  if (platform === 'win32') dataDir = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  else if (platform === 'darwin') dataDir = path.join(home, 'Library', 'Application Support');
  else dataDir = env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(dataDir, 'Claude-3p', 'configLibrary');
}

export function parseCCSwitchClaudeProfile(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new Error('无法读取 CCSwitch Claude Desktop 配置');
  if (profile.inferenceProvider !== 'gateway') throw new Error('请先在 CCSwitch 中应用 Claude Desktop 聚合配置');
  const endpoint = cleanBaseUrl(profile.inferenceGatewayBaseUrl);
  const models = (Array.isArray(profile.inferenceModels) ? profile.inferenceModels : [])
    .map((item) => ({
      id: String(typeof item === 'string' ? item : item?.name || '').trim(),
      label: String(typeof item === 'object' && item ? item.labelOverride || item.name || '' : item || '').trim(),
    }))
    .filter((item, index, all) => item.id && item.id.length <= 200 && all.findIndex((other) => other.id === item.id) === index)
    .slice(0, 200);
  if (!models.length) throw new Error('CCSwitch Claude Desktop 配置中没有可用的聚合模型');
  const authMode = String(profile.inferenceGatewayAuthScheme || 'bearer').toLowerCase().includes('api-key') ? 'api-key' : 'bearer';
  return { endpoint: `${endpoint}/v1`, authMode, models };
}

export async function loadCCSwitchClaudeProfile({ readFileImpl = readFile, platform, env, home } = {}) {
  const dir = ccswitchClaudeProfilePath({ platform, env, home });
  let appliedId = '';
  try {
    const meta = JSON.parse(await readFileImpl(path.join(dir, '_meta.json'), 'utf8'));
    appliedId = typeof meta?.appliedId === 'string' ? meta.appliedId : '';
  } catch {}
  const ids = [appliedId].filter((id) => /^[a-z0-9._-]{1,120}$/i.test(id) && id !== '.' && id !== '..');
  let lastError;
  for (const id of ids) {
    try {
      const profile = JSON.parse(await readFileImpl(path.join(dir, `${id}.json`), 'utf8'));
      return parseCCSwitchClaudeProfile(profile);
    } catch (error) { lastError = error; }
  }
  if (lastError?.message?.includes('没有启用') || lastError?.message?.includes('令牌为空') || lastError?.message?.includes('聚合配置')) throw lastError;
  throw new Error('找不到已应用的 CCSwitch Claude Desktop 配置');
}

export function readCCSwitchClaudeGatewayToken({ env = process.env, home = os.homedir() } = {}) {
  const dbHome = env.CC_SWITCH_HOME || path.join(home, '.cc-switch');
  let db;
  try {
    db = new DatabaseSync(path.join(dbHome, 'cc-switch.db'), { readOnly: true });
    const row = db.prepare('select value from settings where key = ?').get('claude_desktop_gateway_token');
    return String(row?.value || '').trim();
  } catch {
    return '';
  } finally {
    try { db?.close(); } catch {}
  }
}

// Chat requests target the complete Anthropic Messages route, while model
// discovery and action-runner models can use the same authenticated profile.
// The token is consumed server-side and is never included in model-list DTOs.
export async function loadCCSwitchClaudeGatewayProfile(options = {}) {
  const profile = await loadCCSwitchClaudeProfile(options);
  const token = readCCSwitchClaudeGatewayToken(options);
  if (!token) throw new Error('CCSwitch Claude Desktop 网关令牌不可用，请先在 CCSwitch 中应用聚合配置');
  return { ...profile, apiKey: token, authMode: 'bearer' };
}

export async function loadCCSwitchClaudeActionProfile(options = {}) {
  const profile = await loadCCSwitchClaudeGatewayProfile(options);
  // Pi's Anthropic adapter appends /v1/messages; the browser chat proxy does not.
  return { ...profile, endpoint: profile.endpoint.replace(/\/v1\/?$/i, '') };
}

export function extractCCSwitchCodexModels(payload) {
  const source = Array.isArray(payload?.models) ? payload.models : Array.isArray(payload?.data) ? payload.data : [];
  const seen = new Set();
  const models = [];
  for (const item of source) {
    const id = String(item?.slug || item?.id || item?.name || '').trim();
    if (!id || id.length > 200 || item?.supported_in_api === false || ['hide', 'hidden'].includes(String(item?.visibility || '').toLowerCase()) || seen.has(id)) continue;
    seen.add(id);
    const efforts = Array.isArray(item?.supported_reasoning_levels)
      ? item.supported_reasoning_levels.map((level) => String(level?.effort || level || '').trim()).filter(Boolean)
      : null;
    models.push({ id, label: String(item?.display_name || item?.displayName || item?.name || id).trim() || id, ...(efforts ? { efforts } : {}) });
  }
  return models;
}

export async function readCodexConfiguration({ env = process.env, home = os.homedir(), readFileImpl = readFile } = {}) {
  const directory = path.resolve(env.CODEX_HOME || path.join(home, '.codex'));
  try {
    const config = parseToml((await readFileImpl(path.join(directory, 'config.toml'), 'utf8')).replace(/^\uFEFF/, ''));
    const providerId = String(config.model_provider || '').trim();
    const provider = config.model_providers?.[providerId] || {};
    return { directory, config, provider };
  } catch {
    // TOML parser errors may include source lines containing credentials.
    throw new Error('无法读取或解析 Codex config.toml');
  }
}

export async function loadCCSwitchCodexProfile(options = {}) {
  const { directory, config, provider } = await readCodexConfiguration(options);
  const env = options.env || process.env;
  let url;
  try { url = new URL(String(provider.base_url || '')); } catch {}
  if (!url || !['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash) {
    throw new Error('Codex 当前供应商没有使用 CCSwitch 本机聚合网关');
  }
  if (url.port !== '15721' || url.pathname.replace(/\/+$/, '') !== '/v1') throw new Error('Codex 当前供应商没有使用 CCSwitch 本机聚合网关');
  const endpoint = url.toString().replace(/\/+$/, '');
  const envKey = String(provider.env_key || '').trim();
  let apiKey = envKey ? String(env[envKey] || '').trim() : String(provider.experimental_bearer_token || '').trim();
  if (!apiKey && !envKey && provider.requires_openai_auth === true) {
    try {
      const auth = JSON.parse(await (options.readFileImpl || readFile)(path.join(directory, 'auth.json'), 'utf8'));
      apiKey = String(auth.OPENAI_API_KEY || env.OPENAI_API_KEY || '').trim();
    } catch { apiKey = String(env.OPENAI_API_KEY || '').trim(); }
  }
  if ((envKey || provider.requires_openai_auth === true) && !apiKey) throw new Error('Codex 当前供应商的本机认证不可用，请先在 CCSwitch 中应用配置');
  const headers = {};
  for (const [name, value] of Object.entries(provider.http_headers || {})) if (typeof value === 'string') headers[name] = value;
  for (const [name, value] of Object.entries(provider.env_http_headers || {})) if (typeof value === 'string' && env[value]) headers[name] = env[value];
  const connection = { endpoint, format: provider.wire_api === 'chat' ? 'openai-compatible' : 'responses', apiKey, headers, model: String(config.model || '').trim() };
  if (options.includeModels === false) return connection;
  const configured = String(config.model_catalog_json || '').trim();
  if (configured) {
    const file = path.isAbsolute(configured) ? configured : path.resolve(directory, configured);
    try {
      const payload = JSON.parse((await (options.readFileImpl || readFile)(file, 'utf8')).replace(/^\uFEFF/, ''));
      if (Array.isArray(payload?.models) || Array.isArray(payload?.data)) return { ...connection, models: extractCCSwitchCodexModels(payload), source: 'catalog' };
    } catch {}
  }
  let response;
  try {
    response = await (options.fetchImpl || fetch)(endpoint + '/models', {
      headers: { ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}), ...headers },
      redirect: 'error', signal: AbortSignal.timeout(8_000),
    });
  } catch { throw new Error('无法连接 CCSwitch Codex 聚合网关，请确认 CCSwitch 已启动'); }
  if (!response.ok) throw new Error('CCSwitch Codex 模型列表返回 HTTP ' + response.status);
  return { ...connection, models: extractCCSwitchCodexModels(await response.json()), source: 'gateway' };
}

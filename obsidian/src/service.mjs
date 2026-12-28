import { mkdtemp, realpath, rmdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectCodex, listCodexModels, runCodexTurn } from '../../src/agents/codex-session.mjs';
import { Observable } from './local.mjs';
import { cancelRequest, sessionPolicy } from './permissions.mjs';

export function effortFor(model, choices = {}) {
  const allowed = model?.supportedReasoningEfforts || [];
  const saved = choices[model?.value];
  if (allowed.includes(saved)) return saved;
  return allowed.includes(model?.defaultReasoningEffort) ? model.defaultReasoningEffort : undefined;
}
export function workspaceContainsVault(workspace, vault) {
  const within = (base, dir) => {
    const rel = path.relative(base, dir);
    return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
  };
  return within(workspace, vault) || within(vault, workspace);
}
export async function workspacePath(value) {
  if (!value?.trim()) return '';
  if (!path.isAbsolute(value.trim())) throw Error('请输入绝对目录路径，或清空工作区。');
  const result = await realpath(value.trim()).catch(() => '');
  if (!result || !(await stat(result)).isDirectory()) throw Error('工作区不存在或无权访问。');
  return result;
}

// Never put raw provider errors, input, command lines, environment or auth
// values on a notice or in the journal. Keep only actionable diagnoses.
export function diagnostic(error) {
  const message = String(error?.message || error);
  if (/permission policy|permission mismatch|sandbox|策略|隔离/.test(message)) return '本机 Codex 未确认所选权限，未发送问题。请检查版本、模型及管理员策略。';
  if (/modelNotFound/.test(message)) return '当前供应商不支持所选模型，请刷新目录并重新选择。';
  if (/unauthorized/.test(message)) return '认证不可用，请检查本机 CLI 登录和供应商授权。';
  if (/usageLimitExceeded|rateLimitExceeded/.test(message)) return '当前模型用量或频率已达上限，请稍后重试。';
  if (/contextWindowExceeded/.test(message)) return '原生会话超出模型上下文上限，请改用兼容模型或另建独立根卡。';
  if (/unavailable|ENOENT|EACCES|启动/.test(message) && !/workspace/i.test(message)) return '无法启动 Codex CLI，请检查安装、可执行文件和权限。';
  if (/login|account\/read|登录/.test(message) && !message.includes('turn failed')) return 'Codex 尚未登录或认证不可用，请在 CLI 中检查登录。';
  if (/thread\/fork|fork point|checkpoint|thread\/read|原生轮次/.test(message)) return '原生轮次无法恢复。请重试、重新核对定位，或确认新建独立根卡。';
  if (/model\/list|no visible models|模型目录/.test(message)) return '读取模型目录失败，请检查 CLI 与 CC Switch 配置。';
  if (/目录|工作区|workspace unavailable/i.test(message)) return '工作区不可用，请更换目录或清空。';
  if (/effort|推理/.test(message)) return '当前模型不支持此推理强度，请刷新模型并重新选择。';
  if (/disconnected|timeout|断开/.test(message)) return '本机服务已断开或超时。不会自动重发，请先检查恢复状态。';
  return '请求失败。请检查 CLI 登录、模型可用性和本机工具权限后重试。';
}


// One private stdio transport per plugin. Each logical connection gets exactly
// one new thread, and can never consume a sibling's approval or completion.
export class DesktopService extends Observable {
  phase = 'idle';
  models = [];
  message = '打开画布后自动连接';
  routes = new Map();
  attempts = 0;
  generation = 0;
  constructor(settings, connect = connectCodex) {
    super(); this.settings = settings; this.connect = connect;
  }
  setPhase(phase, message) { this.phase = phase; this.message = message; this.changed(); }
  ensure() {
    if (this.disposed) return Promise.reject(Error('disconnected'));
    if (this.opening) return this.opening;
    if (this.rpc && this.phase === 'ready') return Promise.resolve(this.rpc);
    clearTimeout(this.retryTimer);
    const generation = ++this.generation;
    this.setPhase('connecting', '正在连接本机 Codex');
    const task = this.start(generation);
    this.opening = task;
    task.finally(() => { if (this.opening === task) this.opening = null; }).catch(() => {});
    return task;
  }
  async start(generation) {
    const controller = new AbortController();
    this.controller = controller;
    let rpc;
    try {
      if (!this.scratch) this.scratch = await mkdtemp(path.join(tmpdir(), 'wendaflow-obsidian-'));
      controller.signal.throwIfAborted();
      const configured = this.settings.cli?.trim();
      if (configured && !path.isAbsolute(configured)) throw Error('Codex CLI unavailable');
      rpc = await this.connect(this.scratch, (packet, reply) => {
        if (generation !== this.generation) return;
        if (packet.method === 'disconnect') { this.disconnected(generation); return; }
        const route = this.routes.get(packet.params?.threadId);
        if (route) route(packet, reply);
        else if (packet.id != null) reply(cancelRequest(packet.method));
      }, controller.signal, { name: 'wendaflow-obsidian', executable: configured || undefined, experimental: true,
        onSpawn: child => { this.child = child; } });
      const account = await rpc.call('account/read', { refreshToken: false }, 12000);
      if (!account?.account && account?.requiresOpenaiAuth) throw Error('login');
      this.models = await listCodexModels(async () => ({ call: rpc.call, close() {} }));
      if (this.disposed || this.generation !== generation || controller.signal.aborted) throw Error('disconnected');
      this.rpc = rpc;
      this.setPhase('ready', '已连接 · ' + this.models.length + ' 个模型 · 本机专用进程');
      return rpc;
    } catch (error) {
      if (this.generation === generation && !this.disposed) {
        this.generation++;
        this.setPhase('offline', diagnostic(error));
      }
      rpc?.close();
      throw error;
    }
  }
  disconnected(generation) {
    if (this.disposed || this.generation !== generation) return;
    this.generation++; this.rpc = null;
    for (const receiver of this.routes.values()) receiver({ method: 'disconnect' });
    this.routes.clear();
    this.setPhase('offline', diagnostic(Error('disconnected')));
    if (this.attempts++ < 2) {
      this.retryTimer = setTimeout(() => this.ensure().catch(() => {}), 800 * this.attempts);
    }
  }
  async reconnect() {
    if (this.routes.size || this.busy) throw Error('仍有请求正在执行，请先取消或等待完成。');
    if (this.opening) return this.opening;
    this.generation++; this.attempts = 0;
    this.controller?.abort(); this.rpc = null; this.models = [];
    return this.ensure();
  }
  async inspectTurn(point) {
    const rpc = await this.ensure();
    const result = await rpc.call('thread/read', { threadId: point.threadId, includeTurns: true });
    const turn = result.thread?.turns?.find(t => t.id === point.turnId);
    if (result.thread?.id !== point.threadId || !turn) throw Error('原生轮次不可用。');
    return turn;
  }
  async readTurn(point) {
    const turn = await this.inspectTurn(point);
    if (turn.status !== 'completed') throw Error('原生轮次不可用。');
    return turn;
  }
  logicalConnection(rpc, receiver) {
    let id, closed = false;
    return {
      call: async (method, params, timeout) => {
        if (closed || this.rpc !== rpc) throw Error('disconnected');
        const result = await rpc.call(method, params, timeout);
        if (method === 'thread/start' || method === 'thread/fork') {
          id = result.thread?.id;
          if (!id || closed || this.routes.has(id) || this.rpc !== rpc) throw Error('Invalid session checkpoint');
          this.routes.set(id, receiver);
        }
        return result;
      },
      close: () => {
        if (closed) return;
        closed = true;
        if (this.routes.get(id) === receiver) this.routes.delete(id);
        receiver({ method: 'disconnect' });
        if (id && this.rpc === rpc) void rpc.call('thread/unsubscribe', { threadId: id }, 4000).catch(() => {});
      },
    };
  }
  async run(request, hooks) {
    const rpc = await this.ensure();
    const selected = this.models.find(item => item.value === request.model);
    if (!selected) throw Error('模型目录已变化。');
    if (request.effort && !selected.supportedReasoningEfforts.includes(request.effort)) throw Error('推理强度已变化。');
    const workspace = await workspacePath(request.workspace);
    const policy = sessionPolicy(request.permission ?? this.settings.permission, workspace || await realpath(this.scratch), request.id);
    this.busy = (this.busy || 0) + 1;
    try {
      if (request.base) await this.readTurn(request.base);
      return await runCodexTurn({ text: request.text, attachments: request.attachments, workspace,
        model: selected.value, effort: request.effort, base: request.base }, {
        ...hooks, policy, scratch: this.scratch,
        connect: async (_cwd, receiver) => this.logicalConnection(rpc, receiver),
        verified: async session => {
          if (request.base && session.thread.turns.at(-1)?.status !== 'completed') throw Error('Invalid session checkpoint');
          await hooks.verified?.(session);
        },
      });
    } finally { this.busy--; }
  }
  close() {
    this.disposed = true; this.generation++;
    clearTimeout(this.retryTimer);
    for (const receiver of this.routes.values()) receiver({ method: 'disconnect' });
    this.routes.clear(); this.rpc?.close(); this.controller?.abort(); this.rpc = null;
    if (this.scratch) void rmdir(this.scratch).catch(() => {});
    this.setPhase('idle', '服务已停止');
  }
}

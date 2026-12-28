import path from 'node:path';

export const PERMISSIONS = {
  ask: { label: '请求批准', desc: '编辑工作区外文件或联网需请求批准，由 Codex 原生沙箱判定。' },
  auto: { label: '帮我批准', desc: 'Codex 自动审查需要提权的操作。检测到风险时可拒绝或请求你批准。' },
  full: { label: '完全访问权限', desc: '允许 Codex 访问本机文件和网络，无沙箱或提升权限确认。' },
};
export const permissionValue = value => Object.hasOwn(PERMISSIONS, value) ? value : 'full';

const permissionsMethod = 'item/permissions/requestApproval';
const mcpMethod = 'mcpServer/elicitation/request';
const commands = new Set(['item/commandExecution/requestApproval', 'item/fileChange/requestApproval']);
export function cancelRequest(method) {
  if (commands.has(method)) return { decision: 'decline' };
  if (method === permissionsMethod) return { permissions: {}, scope: 'turn' };
  if (method === mcpMethod) return { action: 'decline', content: null, _meta: null };
  return null;
}

export async function serverRequest(method, p, approve, cwd, changes) {
  if (!approve) return cancelRequest(method);
  if (commands.has(method)) {
    if (p.availableDecisions && !p.availableDecisions.includes('accept')) return cancelRequest(method);
    const kind = method.includes('fileChange') ? 'file' : p.networkApprovalContext ? 'network' : 'command';
    const detail = [p.command, changes, p.grantRoot, p.networkApprovalContext && JSON.stringify(p.networkApprovalContext),
      p.additionalPermissions && JSON.stringify(p.additionalPermissions)].filter(Boolean).join('\n');
    if (!detail) return cancelRequest(method);
    return { decision: await approve({ kind, detail, cwd: p.cwd || cwd, reason: p.reason || '' }) ? 'accept' : 'decline' };
  }
  if (method === permissionsMethod) {
    const { fileSystem, network } = p.permissions || {};
    const granted = { ...(network ? { network } : {}), ...(fileSystem ? { fileSystem } : {}) };
    if (await approve({ kind: 'permissions', detail: JSON.stringify(granted, null, 2), cwd: p.cwd || cwd, reason: p.reason || '' })) {
      return { permissions: granted, scope: 'turn' };
    }
  }
  // Structured MCP elicitation is outside the approval dialog's capabilities.
  return cancelRequest(method);
}

export function sessionPolicy(value, cwd, id) {
  const mode = permissionValue(value), full = mode === 'full';
  const approvalPolicy = full ? 'never' : 'on-request';
  const approvalsReviewer = mode === 'auto' ? 'auto_review' : 'user';
  return {
    thread: { approvalPolicy, approvalsReviewer, runtimeWorkspaceRoots: [cwd],
      ...(full ? { sandbox: 'danger-full-access' } : { permissions: ':workspace' }) },
    turn: { clientUserMessageId: id },
    verifyPermissions: s => s.approvalPolicy === approvalPolicy && s.approvalsReviewer === approvalsReviewer &&
      (full ? s.sandbox?.type === 'dangerFullAccess' : s.activePermissionProfile?.id === ':workspace' &&
        s.sandbox?.type === 'workspaceWrite' && s.sandbox.networkAccess === false &&
        s.runtimeWorkspaceRoots?.length === 1 && typeof s.runtimeWorkspaceRoots[0] === 'string' && !path.relative(cwd, s.runtimeWorkspaceRoots[0])),
    serverRequest, cancelRequest,
    notify(method, p, emit) {
      if (method === 'item/autoApprovalReview/started') emit({ type: 'review', status: 'inProgress' });
      if (method === 'item/autoApprovalReview/completed') emit({ type: 'review', status: p.review?.status });
    },
  };
}

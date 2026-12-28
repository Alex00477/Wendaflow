// Synthetic workspace, no paid turns. Verify the effective policy after reconnects.
import { DesktopService } from '../src/service.mjs';
import { sessionPolicy } from '../src/permissions.mjs';
import assert from 'node:assert/strict';
const service = new DesktopService({});
try {
  await service.ensure();
  const model = (service.models.find(m => m.isDefault) || service.models[0]).value;
  for (const mode of ['full', 'ask', 'auto', 'full']) {
    if (mode === 'auto') await service.reconnect();
    const policy = sessionPolicy(mode, service.scratch);
    const result = await service.rpc.call('thread/start', { cwd: service.scratch, model, ephemeral: true, ...policy.thread });
    const { sandbox, approvalsReviewer, approvalPolicy, activePermissionProfile } = result;
    console.log({ mode, sandbox, approvalsReviewer, approvalPolicy, activePermissionProfile });
    assert.ok(policy.verifyPermissions(result));
  }
} finally { service.close(); }

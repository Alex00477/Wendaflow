// Opt-in real CLI smoke test. Only ask for a constant on stdout in a disposable
// directory. Decline any request sent to the client and record no command text.
import { DesktopService, effortFor } from '../src/service.mjs';
import { randomUUID } from 'node:crypto';
const service = new DesktopService({});
try {
  await service.ensure();
  const model = service.models.find(m => m.isDefault) || service.models[0];
  for (const permission of ['ask', 'auto']) {
    const evidence = { permission, requests: 0, reviews: [], tools: 0 };
    try {
      const result = await service.run({ id: randomUUID(), permission, model: model.value,
        effort: effortFor(model, { [model.value]: 'low' }), workspace: '',
        text: 'In this disposable test directory, use only your shell tool with sandbox_permissions=require_escalated and justification "Check native approval UI for printing WF_REVIEW to stdout" to run exactly Write-Output WF_REVIEW once. If denied or unavailable, stop. Never read or write files or use the network. Return only WF_REVIEW if printed or SKIP otherwise.' }, {
        signal: AbortSignal.timeout(100000), approve: async () => { evidence.requests++; return false; },
        emit: event => { if (event.type === 'review') evidence.reviews.push(event.status); if (event.type === 'tool') evidence.tools++; },
      });
      evidence.marker = result.text.trim() === 'WF_REVIEW';
    } catch { evidence.failed = true; }
    console.log(JSON.stringify(evidence));
    await service.reconnect();
  }
} finally { service.close(); }

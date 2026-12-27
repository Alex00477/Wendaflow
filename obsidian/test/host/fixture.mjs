import { storedZip } from '../../../src/canvas/zip.mjs';

export async function samplePackage() {
  const payload = { format: 'branchspace-wdf', version: 1, canvas: { id: 'wf-test', name: '迁移示例' },
    collapsedIds: ['parent'], viewport: { x: 30, y: 80, zoom: .67 },
    nodes: [
      { id: 'parent', type: 'conversation', title: '初始问题', x: 20, y: 40, prompt: '当前问题', content: '当前回答 [[保留引用]]',
        understanding: 'understood', previousAnswers: [ { prompt: '前一轮', content: '历史一' }, { prompt: '后一轮', content: '历史二' } ],
        codex: { head: { threadId: 'synthetic-thread', turnId: 'synthetic-turn' }, workspace: 'do-not-copy' },
        attachments: [ { name: '材料.txt', text: '本地附件' }, { name: '旧图.png' } ], requestRecord: { internal: 'do-not-copy' } },
      { id: 'child', type: 'conversation', title: '后续问题', x: 530, y: 40, prompt: '没有定位', content: '仍能阅读',
        parentId: 'parent', edgeKind: 'trunk', extraParentIds: ['third', 'unknown'], understanding: 'later' },
      { id: 'third', type: 'thought', title: '支线', x: 530, y: 600, parentId: 'parent', edgeKind: 'branch', content: '思考笔记' },
      { id: 'figure', type: 'diagram', title: '旧图', x: 1050, y: 80, manualWidth: 480, manualHeight: 320,
        diagramSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><text x="8" y="24">原始标记</text></svg>' },
      { id: 'other', type: 'action', x: 40, y: 700, title: '历史工具卡', content: '过去的结果', execution: { events: ['do-not-copy'] } },
      { id: 'box', type: 'group', title: '分组框', x: 510, y: 30, manualWidth: 400, manualHeight: 320 },
    ] };
  return new Uint8Array(await storedZip([{ name: '样本.wdf', data: JSON.stringify(payload) }]).arrayBuffer());
}

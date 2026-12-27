const diagramBoard = await hub.create('大图验证');
const dv = await plugin.openBoard(diagramBoard.file);
const dHost = dv.contentEl;
await wait(() => dHost.querySelector('.wendaflow-stage'), 'diagram view');
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90" viewBox="0 0 120 90">' +
  '<defs><marker id="end" markerWidth="8" markerHeight="8" refX="3" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6Z" fill="#fe5101"/></marker></defs>' +
  '<g transform="translate(-340 -250)"><rect width="150" height="90" fill="red"/><rect x="22000" width="150" height="90" fill="green"/>' +
  '<rect y="16000" width="150" height="90" fill="blue"/><rect x="22000" y="16000" width="150" height="90" fill="purple"/>' +
  '<text x="22000" y="16140" font-size="36">末节点</text>' +
  '<path d="M 21500 16120 H21950" fill="none" stroke="black" stroke-width="5" marker-end="url(#end)"/></g>' +
  '<script>window.__wfScriptRan=true</script></svg>';
const source = await diagramBoard.create({ type: 'thought', title: '几何边界', content: '~~~svg\n' + svg + '\n~~~' });
const diagramEl = n => dHost.querySelector('[data-node-id="' + n.id + '"]');
const imageFor = n => diagramEl(n)?.querySelector('.wendaflow-figure img');
const rendered = n => imageFor(n)?.complete && imageFor(n).naturalWidth;
await wait(() => rendered(source), 'inline diagram');
const verifyDiagram = async node => {
  const img = imageFor(node), scroller = img.parentElement;
  assert.ok(img.naturalWidth > 22000 && img.naturalHeight > 16000);
  const clean = Buffer.from(img.src.split(',')[1], 'base64').toString();
  const box = clean.match(/viewBox="([^"]+)/)[1].split(' ').map(Number);
  assert.ok(box[0] < -340 && box[1] < -250);
  assert.ok(box[0] + box[2] > 21810 && box[1] + box[3] > 15890);
  assert.ok(clean.includes('末节点') && clean.includes('marker-end'));
  assert.ok(!clean.includes('<script')); assert.ok(!window.__wfScriptRan);
  assert.ok(scroller.scrollWidth > 22000 && scroller.scrollHeight > 16000);
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d');
  for (const [sx, sy, color] of [[0,0,[255,0,0]],[22000,0,[0,128,0]],[0,16000,[0,0,255]],[22000,16000,[128,0,128]]]) {
    scroller.scrollLeft = sx; scroller.scrollTop = sy;
    ctx.drawImage(img, sx - 340 - box[0] + 30, sy - 250 - box[1] + 30, 1, 1, 0, 0, 1, 1);
    assert.deepEqual([...ctx.getImageData(0,0,1,1).data].slice(0,3), color);
  }
  assert.ok(scroller.scrollTop && scroller.scrollLeft);
  return box;
};
const beforeDrop = await verifyDiagram(source);
await picture('inline-diagram');
const transfer = new DataTransfer();
imageFor(source).dispatchEvent(new DragEvent('dragstart', { dataTransfer: transfer, bubbles: true, cancelable: true }));
const stage = dHost.querySelector('.wendaflow-stage'), bounds = stage.getBoundingClientRect();
stage.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true, clientX: bounds.right - 220, clientY: bounds.top + 285 }));
await wait(() => diagramBoard.doc.nodes.length === 2, 'independent diagram card');
const detached = diagramBoard.doc.nodes[1];
assert.equal(detached.type, 'diagram');
await wait(() => rendered(detached), 'detached diagram');
assert.deepEqual(await verifyDiagram(detached), beforeDrop);
assert.ok((await app.vault.read(app.vault.getFileByPath(detached.path))).includes(svg));
click(diagramEl(detached), '放大图表'); await pause(100);
assert.ok(imageFor(detached).width > 29000);
click(diagramEl(detached), '原始大小');
const mer = await diagramBoard.create({ type: 'thought', title: '原始 Mermaid', content: '~~~mermaid\nflowchart LR\nA[开始] --> B[结束]\n~~~' });
dv.locate(mer.id);
await pause(2000); step('mermaid: ' + diagramEl(mer)?.textContent);
await picture('mermaid');
await wait(() => rendered(mer), 'Mermaid', 10000);
result.diagrams = { corners: 4, viewBox: beforeDrop, originalPreserved: true, mermaid: imageFor(mer).naturalWidth };
step('diagrams passed');

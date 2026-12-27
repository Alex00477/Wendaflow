// Real Electron pointer events are confined to the disposable vault window.
const board = await hub.create('交互验证');
const view = await plugin.openBoard(board.file);
const doc = view.contentEl.ownerDocument;
const find = selector => view.contentEl.querySelector(selector);
const card = n => find('[data-node-id="' + n.id + '"]');
const initial = await board.create({ title: '位置与尺寸', content: '拖动测试' });
await wait(() => card(initial)?.querySelector('.markdown-rendered'), 'initial card');
app.workspace.leftSplit.collapse();
view.locate(initial.id); await pause(450);
const contents = remote.getCurrentWindow().webContents;
const drag = async (from, dx, dy) => {
  const box = from.getBoundingClientRect();
  const x = Math.round(box.left + box.width / 2), y = Math.round(box.top + box.height / 2);
  assert.ok(from.contains(doc.elementFromPoint(x, y)), 'pointer over the intended control');
  for (const [type, a, b] of [['mouseMove', 0, 0], ['mouseDown', 0, 0], ['mouseMove', dx, dy], ['mouseUp', dx, dy]]) {
    contents.sendInputEvent({ type, button: 'left', clickCount: 1, x: x + a, y: y + b,
      modifiers: type === 'mouseMove' && a ? ['leftButtonDown'] : [] });
    await pause(90);
  }
};
await drag(card(initial).querySelector('.wendaflow-card-head strong'), 48, 24);
await wait(() => board.node(initial.id).x > initial.x + 30, 'drag moved card');
const moved = board.node(initial.id);
assert.equal(app.workspace.getLeavesOfType('markdown').length, 0);
await drag(card(initial).querySelector('.wendaflow-resize'), 65, 44);
await wait(() => board.node(initial.id).width > initial.width + 45, 'resize handle');
const resized = board.node(initial.id);
click(view.contentEl, '撤销'); await pause(150);
assert.equal(board.node(initial.id).x, moved.x); assert.equal(board.node(initial.id).width, moved.width);
click(view.contentEl, '重做'); await pause(150);
assert.equal(board.node(initial.id).width, resized.width);
const stage = find('.wendaflow-stage'), startZoom = board.doc.viewport.zoom;
stage.dispatchEvent(new WheelEvent('wheel', { clientX: 300, clientY: 210, deltaY: 92, bubbles: true, cancelable: true }));
await wait(() => board.doc.viewport.zoom < startZoom, 'wheel zoom');
step('native pointer drag and resize, undo, redo and wheel zoom');
result.pointer = { moved: true, resized: true, undo: true, redo: true, wheel: true };

const body = ['[[位置与尺寸]] 和 ==标记== 与 $x^2$', '', '| 名称 | 值 |', '| --- | --- |', '| A | 1 |', '',
  '> [!note] 提示', '> 宿主标记', '', '~~~js', 'window.__wfCode = 1', '~~~', '', '<script>window.__wfCode = 2</script>'].join('\n');
const thought = await board.create({ title: '知识卡', type: 'thought', content: body });
view.locate(thought.id);
await wait(() => card(thought)?.querySelector('table') && card(thought).querySelector('.math') && card(thought).querySelector('.callout'), 'native table, math and callout');
assert.ok(card(thought).querySelector('a.internal-link'));
assert.ok(card(thought).querySelector('mark'));
assert.ok(card(thought).querySelector('code')?.textContent.includes('__wfCode'));
assert.ok(!window.__wfCode && !card(thought).querySelector('script'));
assert.ok(!card(thought).querySelector('.wendaflow-state'));
await picture('native-body');
result.markdown = { table: true, math: true, callout: true, wikiLink: true, mark: true, inertCode: true };
step('native table, math, callout, mark, wiki link and inert code');

const png = width => {
  const canvas = doc.createElement('canvas'); canvas.width = width; canvas.height = 16;
  canvas.getContext('2d').fillRect(0, 0, width, 16);
  return Uint8Array.from(Buffer.from(canvas.toDataURL().split(',')[1], 'base64')).buffer;
};
const asset = await app.vault.createBinary(board.file.parent.path + '/attachments/picture.png', png(44));
const embed = await board.create({ title: '本地附件', type: 'thought', content: '![[picture.png]]' });
view.locate(embed.id);
const assetWidth = () => card(embed)?.querySelector('img')?.naturalWidth;
await wait(() => assetWidth() === 44, 'local attachment embedded');
await app.vault.modifyBinary(asset, png(78));
await wait(() => assetWidth() === 78, 'attachment modified in place');
result.markdown.localImageUpdated = true;
step('local attachment rendered and updated');

const popout = app.workspace.openPopoutLeaf();
try {
  await popout.openFile(board.file, { active: true });
  await wait(() => popout.view.board === board && popout.view.contentEl.querySelector('.wendaflow-stage'), 'pop-out board', 15000);
  const windowDoc = popout.view.contentEl.ownerDocument;
  assert.notEqual(windowDoc, doc);
  popout.view.locate(initial.id);
  const selected = '[data-node-id="' + initial.id + '"].is-selected';
  await wait(() => popout.view.contentEl.querySelector(selected), 'selected in new window');
  assert.ok(!find(selected));
  const state = board.node(initial.id).x;
  const pane = popout.view.contentEl.querySelector('.wendaflow-stage');
  pane.dispatchEvent(new windowDoc.defaultView.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
  await wait(() => board.node(initial.id).x === state + 8 && card(initial)?.style.left === state + 8 + 'px', 'same-document edit visible in both windows');
  assert.equal(plugin.views.size, 2);
} finally { popout.detach(); }
await wait(() => plugin.views.size === 1, 'pop-out detached');
assert.ok(view.board === board);
result.windows = { sharedDoc: true, selectedSeparately: true, detached: true };
step('same board in two host windows, selection isolated, changes shared');

for (const [w, h] of [[24000, 220], [200, 18000]]) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><g transform="translate(-120 -120)">' +
    '<rect width="20" height="20" fill="red"/><rect x="' + w + '" y="' + h + '" width="25" height="25" fill="blue"/>' +
    '<text x="' + w + '" y="' + h + '">终点</text></g></svg>';
  const diagram = await board.create({ title: w + ' × ' + h, type: 'diagram', content: '~~~svg\n' + svg + '\n~~~', width: 560, height: 400 });
  view.locate(diagram.id);
  const getImage = () => card(diagram)?.querySelector('.wendaflow-figure img');
  await wait(() => getImage()?.naturalWidth > w && getImage().naturalHeight > h, 'large single-axis diagram');
  const img = getImage(), scroll = img.parentElement;
  scroll.scrollLeft = w; scroll.scrollTop = h;
  assert.ok(w > h ? scroll.scrollLeft > 20000 : scroll.scrollTop > 15000);
  assert.ok(Buffer.from(img.src.split(',')[1], 'base64').toString().includes('终点'));
}
result.singleAxis = { horizontal: 24000, vertical: 18000 };
step('two single-axis negative-coordinate diagrams');
await board.flush();

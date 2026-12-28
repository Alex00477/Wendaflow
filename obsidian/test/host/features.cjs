{
  const test = await hub.create('新功能');
  const pane = await plugin.openBoard(test.file);
  const area = pane.contentEl;
  const { vault } = app;
  const graphic = '<svg viewBox="0 0 130 65" xmlns="http://www.w3.org/2000/svg"><rect width="120" height="45" fill="blue"/><script>window.__wfScriptRan=true</script></svg>';
  const asset = await vault.create(test.file.parent.path + '/attachments/host.svg', graphic);
  const n = await test.create({ question:'提问摘要', content: ['~~~svg', graphic, '~~~', '', graphic, '', '![[host.svg]]'].join('\n') });
  const leaf = await notes.open(n);
  await wait(() => leaf.view.editor?.getValue().includes(n.noteId), 'editor ready');
  await pause(250);
  await leaf.view.setState({ ...leaf.view.getState(), mode: 'preview' }, { history: false });
  const article = id => area.querySelector('[data-node-id="' + id + '"]');
  const figures = scope => [...scope.querySelectorAll('.wendaflow-figure img')];
  app.workspace.leftSplit.collapse(); await pause(500); pane.locate(n.id);
  await wait(() => [article(n.id), leaf.view.contentEl].every(el => el && figures(el).length === 3 &&
    figures(el).every(img => img.complete && img.naturalWidth >= 120)), 'three SVG formats in card and note');
  for (const el of [article(n.id), leaf.view.contentEl]) {
    for (const img of figures(el)) {
      const clean = Buffer.from(img.src.split(',')[1], 'base64').toString();
      assert.ok(clean.includes('<rect') && !clean.includes('script'));
    }
    const img = figures(el)[0], width = img.width;
    click(el, '放大图表'); await wait(() => img.width > width, 'zoom'); click(el, '适宽');
  }
  assert.ok(!window.__wfScriptRan);
  assert.equal(await vault.read(asset), graphic);
  leaf.view.contentEl.querySelector('.markdown-preview-view').scrollTop = 160;
  await picture('three-svg-formats');
  result.svg = { note: 3, card: 3, clean: true, zoom: true };
  step('SVG preview'); leaf.detach(); await plugin.openBoard(test.file);
  app.workspace.leftSplit.collapse(); await pause(500);
  const doc = area.ownerDocument, contents = remote.getCurrentWindow().webContents;
  const drag = async (from, dx, dy, via) => {
    const center = el => { const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; };
    const [x,y] = center(from);
    assert.ok(from.contains(doc.elementFromPoint(x,y)), 'hit ' + from.tagName);
    for (const [type,a,b] of [['mouseMove',x,y],['mouseDown',x,y],['mouseMove',...(via ? center(via) : [x+15,y+8])],
        ['mouseMove',x+dx,y+dy],['mouseUp',x+dx,y+dy]]) {
      contents.sendInputEvent({ type, button: 'left', clickCount: 1, x: a, y: b,
        modifiers: type === 'mouseMove' && a !== x ? ['leftButtonDown'] : [] });
      await pause(90);
    }
  };
  const moveOnly = async (node, selector, via) => {
    pane.locate(node.id); await pause(400);
    const box = article(node.id), target = box.querySelector(selector), x = test.node(node.id).x, count = test.doc.nodes.length;
    assert.ok(target, selector);
    await drag(target, 260, -30, via ? box.querySelector('[data-wf-handle]') : null);
    await wait(() => test.node(node.id).x > x + 190, 'image body moved card ' + selector);
    assert.equal(count, test.doc.nodes.length);
    step('moved ' + selector);
  };
  await moveOnly(n, '.wendaflow-figure img', true);
  const mer = await test.create({ type: 'thought', content: '~~~mermaid\nflowchart LR\nA --> B\n~~~' });
  pane.locate(mer.id); await wait(() => article(mer.id)?.querySelector('img')?.naturalWidth, 'mermaid');
  await moveOnly(mer, 'img', true);
  const bitmap = document.createElement('canvas'); bitmap.width = 130; bitmap.height = 60;
  await vault.createBinary(test.file.parent.path + '/attachments/photo.png', Uint8Array.from(Buffer.from(bitmap.toDataURL().split(',')[1], 'base64')).buffer);
  const png = await test.create({ type: 'thought', content: '![[photo.png]]' }); pane.locate(png.id);
  await wait(() => article(png.id)?.querySelector('img')?.naturalWidth, 'PNG embed');
  await moveOnly(png, '.image-embed img');
  const group = article(png.id).querySelector('.wendaflow-content');
  // Some other Markdown processors render an inline SVG tree rather than an image.
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('width', '80'); icon.setAttribute('height', '45');
  const rect = document.createElementNS(icon.namespaceURI, 'rect'); rect.setAttribute('width', '80'); rect.setAttribute('height','45');
  icon.append(rect); group.prepend(icon);
  await moveOnly(png, 'svg rect');
  pane.locate(mer.id); await pause(350);
  const count = test.doc.nodes.length;
  await drag(article(mer.id).querySelector('[data-wf-handle]'), 335, 75);
  await wait(() => test.doc.nodes.length === count + 1, 'drag handle detaches exactly once');
  assert.equal(test.doc.nodes.at(-1).type, 'diagram');
  result.gestures = { svg: true, mermaid: true, png: true, nestedRect: true, detached: 1 };
  step('handle only');
}

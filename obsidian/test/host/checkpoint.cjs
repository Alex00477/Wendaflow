{
  await plugin.openBoard(diagramBoard.file);
  dv.locate(detached.id);
  await wait(() => rendered(detached), 'show detached diagram');
  await diagramBoard.flush();
  await plugin.openBoard(board.file);
  board.patch(depth.at(-2).id, { folded: true });
  board.patch(orange.id, { folded: true });
  const savedViewport = { x: 131, y: -78, zoom: .53 };
  board.update({ viewport: savedViewport });
  await pause(500); await board.flush();
  await plugin.saves; await plugin.journal.queue.last;
  assert.equal(plugin.settings.last, board.file.path);
  const snapshot = { file: board.file.path, id: board.id, root: rootNode.id, noteId: rootNode.noteId,
    viewport: savedViewport, folded: [orange.id, depth.at(-2).id], hidden: depth.at(-1).id, keep: early.id,
    diagram: diagramBoard.file.path, detached: detached.id, bounds: beforeDrop, count: app.vault.getMarkdownFiles().length };
  fs.writeFileSync(path.join(root, 'snapshot.json'), JSON.stringify(snapshot));
  app.workspace.requestSaveLayout();
  await wait(() => {
    try {
      const layout = fs.readFileSync(path.join(root, 'Lab', '.obsidian', 'workspace.json'), 'utf8');
      return layout.includes(snapshot.file) && layout.includes(snapshot.diagram);
    } catch { return false; }
  }, 'saved host workspace');
  await pause(1200);
  result.beforeRestart = { canvases: hub.files().length, notes: snapshot.count, saved: true };
  step('ready for full host restart');
}

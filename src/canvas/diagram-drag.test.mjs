import test from 'node:test';
import assert from 'node:assert/strict';
import { DIAGRAM_DRAG_MIME, diagramDropPosition, diagramIntrinsicSize, isDiagramDrag, parseDiagramDragPayload } from './diagram-drag.mjs';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 400"><path d="M0 0h1600v400H0z"/></svg>';

test('diagram drag payload keeps the full SVG snapshot and its source kind', () => {
  const diagram = parseDiagramDragPayload(JSON.stringify({ svg, source: 'mermaid', width: 1600, height: 400 }));
  assert.equal(DIAGRAM_DRAG_MIME, 'application/x-wendaflow-svg');
  assert.deepEqual(diagram, { svg, source: 'mermaid', width: 1600, height: 400 });
});

test('diagram dimensions come from viewBox before presentation dimensions', () => {
  assert.deepEqual(diagramIntrinsicSize('<svg width="900" height="700" viewBox="0 0 1800 450"></svg>'), { width: 1800, height: 450 });
  assert.deepEqual(diagramIntrinsicSize('<svg width="900px" height="700px"></svg>'), { width: 900, height: 700 });
});

test('oversized snapshots fit within canvas limits without losing a normal aspect ratio', () => {
  const diagram = parseDiagramDragPayload(JSON.stringify({ svg, source: 'svg', width: 16000, height: 4000 }));
  assert.deepEqual({ width: diagram.width, height: diagram.height }, { width: 4800, height: 1200 });
});

test('ordinary text, URLs, incomplete SVG and unknown sources are not diagrams', () => {
  for (const value of ['https://example.com/diagram.svg', 'hello', '', '<svg/>']) {
    assert.equal(parseDiagramDragPayload(value), null);
  }
  assert.equal(parseDiagramDragPayload(JSON.stringify({ svg, source: 'url' })), null);
  assert.equal(parseDiagramDragPayload(JSON.stringify({ svg: '<svg></svg><script/>', source: 'svg' })), null);
});

test('only the dedicated MIME type activates a diagram drop', () => {
  assert.equal(isDiagramDrag({ types: [DIAGRAM_DRAG_MIME] }), true);
  assert.equal(isDiagramDrag({ types: ['text/plain', 'text/uri-list', 'Files'] }), false);
  assert.equal(isDiagramDrag(null), false);
});

test('diagram drop placement converts screen coordinates to centered world coordinates', () => {
  assert.deepEqual(diagramDropPosition({
    clientX: 500,
    clientY: 340,
    rect: { left: 100, top: 40 },
    viewport: { x: 20, y: -10, zoom: 2 },
    width: 200,
    height: 100,
  }), { x: 90, y: 105 });
  assert.equal(diagramDropPosition({ clientX: 1, clientY: 1, rect: null, viewport: {}, width: 10, height: 10 }), null);
});

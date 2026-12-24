import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseDiagramDragPayload } from "../canvas/diagram-drag.mjs";
import {
  DIAGRAM_DRAG_MIME,
  buildDiagramDragPayload,
  startDiagramDrag,
  writeDiagramDragPayload,
} from "./diagramDragSource.mjs";

const sanitizedSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 320"><path d="M0 0h960v320H0z"/></svg>';
const renderedMermaid =
  '<svg id="mermaid-1" width="2788" height="94" viewBox="-84 -41 2788 94" xmlns="http://www.w3.org/2000/svg"><g><rect width="2788" height="94" /></g></svg>';

test("SVG drag payload publishes the sanitized source snapshot and intrinsic dimensions", () => {
  const payload = buildDiagramDragPayload({ svg: `  ${sanitizedSvg}  `, source: "svg" });
  assert.deepEqual(payload, { svg: sanitizedSvg, source: "svg", width: 960, height: 320 });
  assert.equal(DIAGRAM_DRAG_MIME, "application/x-wendaflow-svg");
});

test("Mermaid drag payload uses the fully rendered SVG and viewBox dimensions", () => {
  const payload = buildDiagramDragPayload({ svg: renderedMermaid, source: "mermaid" });
  assert.deepEqual(payload, { svg: renderedMermaid, source: "mermaid", width: 2788, height: 94 });
});

test("dragstart writes only the dedicated MIME payload and cancels card/canvas gesture propagation", () => {
  const writes = new Map();
  const dataTransfer = {
    effectAllowed: "none",
    setData(type, value) { writes.set(type, value); },
  };
  let stopped = false;
  let prevented = false;
  const event = {
    dataTransfer,
    stopPropagation() { stopped = true; },
    preventDefault() { prevented = true; },
  };
  const payload = startDiagramDrag(event, { svg: sanitizedSvg, source: "svg" });
  assert.equal(stopped, true);
  assert.equal(prevented, false);
  assert.equal(dataTransfer.effectAllowed, "copy");
  assert.deepEqual([...writes.keys()], [DIAGRAM_DRAG_MIME]);
  assert.deepEqual(JSON.parse(writes.get(DIAGRAM_DRAG_MIME)), payload);
  assert.deepEqual(parseDiagramDragPayload(writes.get(DIAGRAM_DRAG_MIME)), payload);
});

test("invalid diagram payloads are rejected instead of hijacking the drag", () => {
  for (const input of [
    { svg: "hello", source: "svg" },
    { svg: "<svg></svg><script/>", source: "svg" },
    { svg: sanitizedSvg, source: "url" },
    { svg: sanitizedSvg, source: "svg", width: -1, height: Number.NaN },
  ]) {
    if (input.width === -1) {
      assert.deepEqual(buildDiagramDragPayload(input), { svg: sanitizedSvg, source: "svg", width: 960, height: 320 });
      continue;
    }
    assert.equal(buildDiagramDragPayload(input), null);
  }
  let prevented = false;
  let stopped = false;
  const writes = [];
  const result = startDiagramDrag(
    { dataTransfer: { setData: (...args) => writes.push(args) }, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } },
    { svg: "not a diagram", source: "mermaid" },
  );
  assert.equal(result, null);
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(writes.length, 0);
  assert.equal(writeDiagramDragPayload(null, { svg: sanitizedSvg, source: "svg" }), false);
  assert.equal(writeDiagramDragPayload({ setData() { throw new Error("blocked"); } }, { svg: sanitizedSvg, source: "svg" }), false);
});

test("RichMarkdown wires draggable SVG and Mermaid blocks to the dedicated drag-source seam", () => {
  const source = fs.readFileSync(new URL("./RichMarkdown.jsx", import.meta.url), "utf8");
  assert.match(source, /data-diagram-source="svg"[\s\S]{0,220}onDragStart=\{\(event\) => startDiagramDrag\(event, \{ svg: safeSvg, source: "svg" \}\)\}/);
  assert.match(source, /data-diagram-source="mermaid"[\s\S]{0,220}onDragStart=\{\(event\) => startDiagramDrag\(event, \{ svg: result\.svg, source: "mermaid" \}\)\}/);
});

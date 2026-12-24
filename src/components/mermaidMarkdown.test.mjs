import test from "node:test";
import assert from "node:assert/strict";
import {
  MERMAID_BASE_CONFIG,
  buildMermaidInitializeOptions,
  getSvgIntrinsicSize,
  normalizeMermaidSvg,
} from "./mermaidMarkdown.mjs";

test("Mermaid init options disable responsive max-width across every diagram config section", () => {
  const resolved = {
    startOnLoad: true,
    securityLevel: "loose",
    theme: "dark",
    themeVariables: { primaryColor: "#123456" },
    flowchart: { useMaxWidth: true, curve: "basis", htmlLabels: true },
    sequence: { useMaxWidth: true, diagramMarginX: 12 },
    class: { useMaxWidth: true, padding: 8 },
    gantt: { useMaxWidth: true },
  };
  const options = buildMermaidInitializeOptions(resolved);
  assert.equal(options.startOnLoad, false);
  assert.equal(options.startOnLoad, MERMAID_BASE_CONFIG.startOnLoad);
  assert.equal(options.securityLevel, "strict");
  for (const key of ["flowchart", "sequence", "class", "gantt"]) {
    assert.equal(options[key].useMaxWidth, false, `${key}.useMaxWidth`);
  }
  assert.equal(options.flowchart.curve, "basis");
  assert.equal(options.flowchart.htmlLabels, true);
  assert.equal(options.sequence.diagramMarginX, 12);
  assert.equal(options.class.padding, 8);
  assert.equal(options.theme, "dark");
  assert.deepEqual(options.themeVariables, { primaryColor: "#123456" });
});

test("intrinsic SVG size prefers viewBox and ignores percentage sizing", () => {
  assert.deepEqual(
    getSvgIntrinsicSize('<svg width="900" height="700" viewBox="0 0 1800 450"><g /></svg>'),
    { width: 1800, height: 450 },
  );
  assert.deepEqual(
    getSvgIntrinsicSize('<svg width="900px" height="700px"><rect /></svg>'),
    { width: 900, height: 700 },
  );
  assert.equal(getSvgIntrinsicSize('<svg width="100%" height="100%"><g /></svg>'), null);
  assert.equal(getSvgIntrinsicSize('<svg viewBox="0 0 0 400"><g /></svg>'), null);
  assert.equal(getSvgIntrinsicSize("not an svg"), null);
});

test("normalizeMermaidSvg replaces responsive root sizing with natural scrollable dimensions", () => {
  const raw =
    '<svg id="mermaid-1" width="100%" xmlns="http://www.w3.org/2000/svg" viewBox="-84 -41 2788 94" style="max-width: 2788px;" role="graphics-document document"><g><rect width="2788" height="94" /></g></svg>';
  const normalized = normalizeMermaidSvg(raw);
  assert.equal(normalized.width, 2788);
  assert.equal(normalized.height, 94);
  assert.match(normalized.svg, /\bwidth="2788"/);
  assert.match(normalized.svg, /\bheight="94"/);
  assert.match(normalized.svg, /viewBox="-84 -41 2788 94"/);
  assert.doesNotMatch(normalized.svg, /width="100%"/);
  assert.doesNotMatch(normalized.svg, /max-width\s*:/);
  assert.match(normalized.svg, /<rect width="2788" height="94" \/>/);

  const again = normalizeMermaidSvg(normalized.svg);
  assert.equal(again.svg, normalized.svg);
  assert.deepEqual({ width: again.width, height: again.height }, { width: 2788, height: 94 });
});

test("normalizeMermaidSvg leaves unsized SVGs untouched", () => {
  const raw = '<svg width="100%" height="100%" viewBox="0 0 0 0"><g /></svg>';
  const normalized = normalizeMermaidSvg(raw);
  assert.equal(normalized.svg, raw);
  assert.equal(normalized.width, null);
  assert.equal(normalized.height, null);
  assert.deepEqual(normalizeMermaidSvg(null), { svg: null, width: null, height: null });
});

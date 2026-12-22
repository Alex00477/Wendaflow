import test from 'node:test';
import assert from 'node:assert/strict';
import { isCompleteSvg, normalizeStandaloneSvgs } from './svgMarkdown.mjs';

test('wraps standalone SVG markup as an svg code block', () => {
  const nl = String.fromCharCode(10);
  const result = normalizeStandaloneSvgs('before' + nl + '<svg viewBox="0 0 10 10"><rect width="10" height="10" /></svg>' + nl + 'after');
  const fence = String.fromCharCode(96).repeat(3);
  assert.match(result, new RegExp(fence + 'svg\\s*<svg viewBox="0 0 10 10"><rect width="10" height="10" />\\s*</svg>\\s*' + fence));
  assert.match(result, /before/);
  assert.match(result, /after/);
});

test('does not rewrite SVG already inside a fenced code block', () => {
  const fence = String.fromCharCode(96).repeat(3);
  const source = fence + 'svg' + String.fromCharCode(10) + '<svg><circle r="4" /></svg>' + String.fromCharCode(10) + fence;
  assert.equal(normalizeStandaloneSvgs(source), source);
});

test('recognizes complete SVG blocks and rejects partial streams', () => {
  assert.equal(isCompleteSvg('<svg><path d="M0 0" /></svg>' + String.fromCharCode(10)), true);
  assert.equal(isCompleteSvg('<svg><path d="M0 0" />'), false);
  assert.equal(isCompleteSvg('plain text'), false);
});

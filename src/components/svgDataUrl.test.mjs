import test from 'node:test';
import assert from 'node:assert/strict';
import { svgToDataUrl } from './svgDataUrl.mjs';

test('SVG data URLs encode Unicode and XML safely for image rendering', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>你好 &amp; hi</text></svg>';
  const url = svgToDataUrl(svg);
  assert.match(url, /^data:image\/svg\+xml;base64,/);
  assert.equal(Buffer.from(url.split(',')[1], 'base64').toString('utf8'), svg);
});

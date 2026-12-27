import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  MERMAID_SCROLL_SELECTOR,
  findScrollableDiagramScroller,
  isHorizontallyScrollable,
  isScrollableDiagramTouchTarget,
  isVerticallyScrollable,
  resolveDiagramWheelAction,
  shouldOwnCardWheel,
} from "./mermaidScroll.mjs";

function fakeScroller({ scrollWidth = 1200, clientWidth = 400, scrollHeight = 80, clientHeight = 80 } = {}) {
  return { scrollWidth, clientWidth, scrollHeight, clientHeight, scrollLeft: 0 };
}
function fakeTarget(scroller) {
  return { closest: (selector) => (selector === MERMAID_SCROLL_SELECTOR ? scroller : null) };
}
function fakeHost(scroller, { scrollWidth = 400, clientWidth = 400, scrollHeight = 80, clientHeight = 80 } = {}) {
  return { scrollWidth, clientWidth, scrollHeight, clientHeight, contains: (node) => node === scroller };
}
function wheelEvent(target, overrides = {}) {
  return {
    target,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    deltaX: 0,
    deltaY: 120,
    deltaMode: 0,
    ...overrides,
  };
}

test("scrollability tolerates sub-pixel rounding and ignores null elements", () => {
  assert.equal(isHorizontallyScrollable({ scrollWidth: 1201, clientWidth: 400 }), true);
  assert.equal(isHorizontallyScrollable({ scrollWidth: 401, clientWidth: 400 }), false);
  assert.equal(isHorizontallyScrollable(null), false);
  assert.equal(isVerticallyScrollable({ scrollHeight: 900, clientHeight: 300 }), true);
  assert.equal(isVerticallyScrollable({ scrollHeight: 300, clientHeight: 300 }), false);
});

test("scrollable diagram lookup stays inside the owning card boundary", () => {
  const scroller = fakeScroller();
  const target = fakeTarget(scroller);
  const host = fakeHost(scroller);
  assert.equal(findScrollableDiagramScroller(target, host), scroller);
  assert.equal(findScrollableDiagramScroller(target, fakeHost(null)), null);
  assert.equal(findScrollableDiagramScroller(fakeTarget(fakeScroller({ scrollWidth: 400, clientWidth: 400 })), host), null);
  assert.equal(findScrollableDiagramScroller({ closest: () => null }, host), null);
  assert.equal(findScrollableDiagramScroller(null, host), null);

  assert.equal(isScrollableDiagramTouchTarget(target), true);
  assert.equal(isScrollableDiagramTouchTarget({ closest: () => fakeScroller({ scrollWidth: 390, clientWidth: 400 }) }), false);
  assert.equal(isScrollableDiagramTouchTarget(null), false);
});

test("Ctrl/Meta wheel stays available to canvas zoom even over a wide diagram", () => {
  const scroller = fakeScroller();
  const host = fakeHost(scroller);
  const target = fakeTarget(scroller);
  assert.equal(resolveDiagramWheelAction(wheelEvent(target, { ctrlKey: true }), host), null);
  assert.equal(resolveDiagramWheelAction(wheelEvent(target, { metaKey: true }), host), null);
  assert.equal(shouldOwnCardWheel(wheelEvent(target, { ctrlKey: true }), host), false);
});

test("horizontal and Shift wheel gestures use native local diagram scrolling", () => {
  const scroller = fakeScroller();
  const host = fakeHost(scroller);
  const target = fakeTarget(scroller);
  assert.deepEqual(resolveDiagramWheelAction(wheelEvent(target, { deltaX: 90, deltaY: 0 }), host), {
    type: "native-scroll",
    scroller,
  });
  assert.deepEqual(resolveDiagramWheelAction(wheelEvent(target, { deltaY: 120, shiftKey: true }), host), {
    type: "native-scroll",
    scroller,
  });
});

test("plain vertical mouse wheel pans a wide diagram when the card cannot scroll vertically", () => {
  const scroller = fakeScroller();
  const host = fakeHost(scroller);
  const target = fakeTarget(scroller);
  assert.equal(shouldOwnCardWheel(wheelEvent(target, { deltaY: 120 }), host), true);
  assert.deepEqual(resolveDiagramWheelAction(wheelEvent(target, { deltaY: 120 }), host), {
    type: "horizontal-scroll",
    scroller,
    delta: 120,
  });
  assert.equal(resolveDiagramWheelAction(wheelEvent(target, { deltaY: -3, deltaMode: 1 }), host).delta, -48);

  // A tall card keeps native vertical reading when the pointer is over a diagram.
  const tallHost = fakeHost(scroller, { scrollHeight: 1400, clientHeight: 400 });
  assert.deepEqual(resolveDiagramWheelAction(wheelEvent(target, { deltaY: 120 }), tallHost), {
    type: "native-scroll",
    scroller,
  });
});

test("non-diagram wheel routing keeps card scrolling and canvas zoom unchanged", () => {
  const plainTarget = { closest: () => null };
  const tallHost = { scrollWidth: 400, clientWidth: 400, scrollHeight: 1400, clientHeight: 400, contains: () => false };
  const fitHost = fakeHost(null);
  assert.deepEqual(resolveDiagramWheelAction(wheelEvent(plainTarget), tallHost), { type: "native-scroll", scroller: null });
  assert.equal(resolveDiagramWheelAction(wheelEvent(plainTarget), fitHost), null);

  const narrow = fakeScroller({ scrollWidth: 400, clientWidth: 400 });
  assert.equal(resolveDiagramWheelAction(wheelEvent(fakeTarget(narrow)), fakeHost(narrow)), null);
});

test("layout CSS keeps one bounded scrollport with natural SVG width and mobile touch panning", () => {
  const css = fs.readFileSync(new URL("./rich-markdown.css", import.meta.url), "utf8");
  assert.match(MERMAID_SCROLL_SELECTOR, /\.wf-svg-block/);
  assert.match(css, /\.wf-svg-image\s*\{[^}]*max-width:\s*none/);
  const blockRule = css.match(/\.wf-mermaid-block\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(blockRule, /overflow:\s*hidden/, "figure never widens the card or page");
  assert.doesNotMatch(blockRule, /overflow-x:\s*auto/, "figure is not a second nested scroller");

  const diagramRule = css.match(/\.wf-mermaid-diagram\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(diagramRule, /overflow-x:\s*auto/, "diagram is the single horizontal scrollport");
  assert.match(diagramRule, /overflow-y:\s*hidden/);
  assert.match(diagramRule, /overscroll-behavior-x:\s*contain/);
  assert.match(diagramRule, /max-width:\s*100%/);

  const svgRule = css.match(/\.wf-mermaid-diagram svg\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(svgRule, /width:\s*auto/);
  assert.match(svgRule, /max-width:\s*none/, "SVG keeps its natural width instead of being compressed");
  assert.doesNotMatch(svgRule, /max-width:\s*100%/);
  assert.match(css, /:root \.app-shell \.canvas \.node \.wf-mermaid-diagram,[\s\S]*?touch-action:\s*pan-x pan-y/);

  const main = fs.readFileSync(new URL("../main.jsx", import.meta.url), "utf8");
  assert.match(main, /resolveDiagramWheelAction\(event, event\.currentTarget\)/);
  assert.match(main, /if \(isScrollableDiagramTouchTarget\(target\)\) return;/);
  assert.match(main, /if \(isScrollableDiagramTouchTarget\(event\.target\)\) return;/);
  assert.match(main, /if \(isScrollableDiagramTouchTarget\(event\.target\)\) return;\s*\n\s*const lockedOwner/);
});

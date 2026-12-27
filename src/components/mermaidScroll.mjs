// Scroll-ownership helpers for rendered Markdown diagrams. Pure DOM-shape checks so
// canvas wheel/touch handlers and the regression tests share one definition.

export const MERMAID_SCROLL_SELECTOR = ".wf-mermaid-diagram, .wf-svg-block";
const SCROLL_TOLERANCE = 1;

function exceedsScrollport(element, axis) {
  if (!element) return false;
  const scrollSize = Number(element[axis === "x" ? "scrollWidth" : "scrollHeight"]);
  const clientSize = Number(element[axis === "x" ? "clientWidth" : "clientHeight"]);
  return Number.isFinite(scrollSize) && Number.isFinite(clientSize) && scrollSize > clientSize + SCROLL_TOLERANCE;
}

export function isHorizontallyScrollable(element) {
  return exceedsScrollport(element, "x");
}

export function isVerticallyScrollable(element) {
  return exceedsScrollport(element, "y");
}

export function findScrollableDiagramScroller(target, boundary = null) {
  if (!target || typeof target.closest !== "function") return null;
  const scroller = target.closest(MERMAID_SCROLL_SELECTOR);
  if (!scroller) return null;
  if (boundary && typeof boundary.contains === "function" && !boundary.contains(scroller)) return null;
  return isHorizontallyScrollable(scroller) ? scroller : null;
}

// A touch that starts inside a wide diagram belongs to the browser's native
// horizontal scroller instead of the canvas pan gesture recognizer.
export function isScrollableDiagramTouchTarget(target) {
  return Boolean(findScrollableDiagramScroller(target));
}

function wheelDeltaPixels(event, scroller) {
  const deltaY = Number(event?.deltaY) || 0;
  if (event?.deltaMode === 1) return deltaY * 16;
  if (event?.deltaMode === 2) return deltaY * (Number(scroller?.clientWidth) || 1);
  return deltaY;
}

// Decide who owns a wheel event that bubbles from Markdown content:
// - Ctrl/Meta wheel keeps the canvas zoom shortcut.
// - Horizontal-wheel, Shift-wheel and vertically scrolling cards use native scrolling.
// - A plain vertical mouse wheel over a horizontally scrollable diagram, in a card
//   without vertical travel, pans the diagram locally instead of leaking to zoom.
// - Anything that is not inside a scrollable surface returns null so the canvas zooms.
export function resolveDiagramWheelAction(event, host) {
  if (!event || event.ctrlKey || event.metaKey) return null;
  const scroller = findScrollableDiagramScroller(event.target, host);
  const hostScrollsVertically = isVerticallyScrollable(host);
  if (scroller) {
    const deltaX = Number(event.deltaX) || 0;
    const deltaY = Number(event.deltaY) || 0;
    if (!hostScrollsVertically && !event.shiftKey && Math.abs(deltaY) > Math.abs(deltaX)) {
      return { type: "horizontal-scroll", scroller, delta: wheelDeltaPixels(event, scroller) };
    }
    return { type: "native-scroll", scroller };
  }
  if (hostScrollsVertically || isHorizontallyScrollable(host)) {
    return { type: "native-scroll", scroller: null };
  }
  return null;
}

export function shouldOwnCardWheel(event, host) {
  return Boolean(resolveDiagramWheelAction(event, host));
}

import { cleanSvgRoot } from './svgMarkdown.mjs';

// Older snapshots can contain HTML void tags (e.g. <br>) inside foreignObject.
// The template is inert. Never mount the original, potentially saved markup.
export function imageMarkup(svg) {
  if (typeof document === 'undefined' || !/<foreignObject\b/i.test(svg)) return svg;
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (parsed.documentElement.localName === 'svg' && !parsed.querySelector('parsererror')) return svg;
  const template = document.createElement('template');
  template.innerHTML = svg;
  const root = template.content.querySelector('svg');
  return root ? new XMLSerializer().serializeToString(root) : svg;
}

export function measureDiagram(svg) {
  if (typeof document === 'undefined' || !document.body) return null;
  const root = cleanSvgRoot(svg);
  if (!root) return null;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;contain:strict';
  host.attachShadow({ mode: 'closed' }).append(root);
  document.body.append(host);
  try {
    // SVG units include child transforms without canvas zoom or card clipping.
    const { x, y, width, height } = root.getBBox();
    // Chromium can ignore getBBox's optional stroke/marker flags.
    let margin = 16;
    for (const item of root.querySelectorAll('[stroke-width]')) {
      const stroke = parseFloat(item.getAttribute('stroke-width'));
      if (Number.isFinite(stroke)) margin = Math.max(margin, stroke / 2 + 2);
    }
    return { x, y, width, height, margin };
  } catch {
    return null;
  } finally {
    host.remove();
  }
}

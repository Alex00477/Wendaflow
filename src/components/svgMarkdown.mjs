const FENCE = String.fromCharCode(96).repeat(3);
const SVG_FENCE_RE = new RegExp('(' + FENCE + '[\\s\\S]*?' + FENCE + '|~~~[\\s\\S]*?~~~)', 'g');
const SVG_TAG_RE = /<svg\b[\s\S]*?<\/svg\s*>/gi;

// Turn standalone SVG markup into the same fenced block that the Markdown
// renderer already knows how to intercept. Existing code fences are skipped.
export function normalizeStandaloneSvgs(markdown = '') {
  const parts = String(markdown).split(SVG_FENCE_RE);
  return parts.map((part, index) => {
    if (index % 2 === 1) return part;
    return part.replace(SVG_TAG_RE, (svg) => '\n\n' + FENCE + 'svg\n' + svg.trim() + '\n' + FENCE + '\n\n');
  }).join('');
}

export function isCompleteSvg(markup = '') {
  return /<svg\b/i.test(markup) && /<\/svg\s*>\s*$/i.test(String(markup).trim());
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const ELEMENTS = new Set([
  'svg', 'g', 'defs', 'marker', 'path', 'rect', 'circle', 'ellipse', 'line', 'foreignobject',
  'polyline', 'polygon', 'text', 'tspan', 'lineargradient', 'radialgradient',
  'stop', 'clippath', 'mask', 'pattern', 'symbol', 'use', 'title', 'desc',
]);
const ATTRIBUTES = new Set([
  'viewbox', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy',
  'r', 'rx', 'ry', 'd', 'points', 'fill', 'fill-opacity', 'stroke',
  'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit', 'opacity',
  'transform', 'text-anchor', 'dominant-baseline', 'font-family', 'font-size',
  'font-weight', 'font-style', 'letter-spacing', 'marker-start', 'marker-mid',
  'marker-end', 'preserveaspectratio', 'fill-rule', 'clip-rule', 'id',
  'gradientunits', 'gradienttransform', 'offset', 'stop-color', 'stop-opacity',
  'clippathunits', 'maskunits', 'patternunits', 'patterntransform', 'markerwidth',
  'markerheight', 'refx', 'refy', 'orient', 'textlength', 'lengthadjust',
  'href', 'xlink:href',
]);

function safeSvgAttribute(name, value) {
  const lower = name.toLowerCase();
  if (lower.startsWith('on') || lower === 'style' || !ATTRIBUTES.has(lower)) return null;
  if (value.includes('\\') || /javascript:|data:text\/html|[<>]/i.test(value)) return null;
  if (lower === 'href' || lower === 'xlink:href') {
    return /^#[a-z0-9_.:-]+$/i.test(value.trim()) ? value.trim() : null;
  }
  if (/url\s*\(/i.test(value) && !/^url\(\s*#[a-z0-9_.:-]+\s*\)$/i.test(value.trim())) return null;
  if (lower === 'id' && !/^[a-z_][a-z0-9_.:-]*$/i.test(value.trim())) return null;
  return value;
}

// Only text formatting is needed for foreignObject labels.
const LABEL_TAGS = new Set(['div', 'span', 'p', 'br', 'b', 'strong', 'i', 'em', 'sub', 'sup']);
function copyNode(source, targetDocument, label = false) {
  if (source.nodeType === 3 || source.nodeType === 4) return targetDocument.createTextNode(source.nodeValue || '');
  if (source.nodeType !== 1) return null;
  const name = source.localName || source.nodeName;
  if (label) {
    if (!LABEL_TAGS.has(name)) return null;
    const text = targetDocument.createElementNS('http://www.w3.org/1999/xhtml', name);
    for (const child of source.childNodes) {
      const clean = copyNode(child, targetDocument, true);
      if (clean) text.appendChild(clean);
    }
    return text;
  }
  if (!ELEMENTS.has(String(name).toLowerCase())) return null;
  const target = targetDocument.createElementNS(SVG_NS, name);
  for (const attribute of Array.from(source.attributes || [])) {
    const value = safeSvgAttribute(attribute.name, attribute.value);
    if (value !== null) target.setAttribute(attribute.name, value);
  }
  for (const child of Array.from(source.childNodes || [])) {
    const cleanChild = copyNode(child, targetDocument, name.toLowerCase() === 'foreignobject');
    if (cleanChild) target.appendChild(cleanChild);
  }
  return target;
}

// SVG is active content. Keep only the small diagram vocabulary needed by the
// model output and keep a clean tree for measurement and image serialization.
export function cleanSvgRoot(markup = '') {
  if (typeof DOMParser === 'undefined' || typeof XMLSerializer === 'undefined' || typeof document === 'undefined') return null;
  const parsed = new DOMParser().parseFromString(String(markup), 'image/svg+xml');
  const root = parsed.documentElement;
  if (!root || String(root.localName || root.nodeName).toLowerCase() !== 'svg') return null;
  const targetDocument = document.implementation.createDocument(SVG_NS, 'svg', null);
  const cleanRoot = copyNode(root, targetDocument);
  if (!cleanRoot) return null;
  cleanRoot.setAttribute('xmlns', SVG_NS);
  return cleanRoot;
}

export function sanitizeSvgMarkup(markup) {
  const root = cleanSvgRoot(markup);
  return root ? new XMLSerializer().serializeToString(root) : null;
}

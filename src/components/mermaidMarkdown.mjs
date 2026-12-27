import { measureDiagram, imageMarkup } from './diagramBounds.mjs';
let mermaidPromise = null;

export const MERMAID_BASE_CONFIG = { startOnLoad: false, securityLevel: "strict" };

// Mermaid defaults every diagram type to `useMaxWidth: true`, which emits
// `<svg width="100%" style="max-width: …px">`. Inside a narrow Markdown card that
// squeezes a wide graph into the card instead of letting it overflow into a local
// scroller, so the outer columns can never be reached. Turn the option off for every
// diagram config section Mermaid resolves so the SVG keeps its natural width.
export function buildMermaidInitializeOptions(config = {}) {
  const options = { ...MERMAID_BASE_CONFIG };
  for (const [key, value] of Object.entries(config || {})) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      if (key !== "startOnLoad" && key !== "securityLevel") options[key] = value;
      continue;
    }
    // `class` reads useMaxWidth even though Mermaid's resolved default omits the key.
    options[key] =
      typeof value.useMaxWidth === "boolean" || key === "class"
        ? { ...value, useMaxWidth: false }
        : { ...value };
  }
  // Keep the renderer's security and lifecycle flags authoritative over resolved defaults.
  options.startOnLoad = MERMAID_BASE_CONFIG.startOnLoad;
  options.securityLevel = MERMAID_BASE_CONFIG.securityLevel;
  return options;
}

const SVG_OPEN_TAG = /<svg\b[^>]*>/i;

function readAttribute(openTag, name) {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = openTag.match(pattern);
  return match ? String(match[1] ?? match[2] ?? "").trim() : null;
}

function parseLength(value) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text || text.endsWith("%")) return null;
  const parsed = Number.parseFloat(text);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseViewBox(openTag) {
  const raw = readAttribute(openTag, "viewBox");
  if (!raw) return null;
  const parts = raw.split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite) || parts[2] <= 0 || parts[3] <= 0) return null;
  return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
}

function roundDimension(value) {
  return Math.round(value * 100) / 100;
}

// Intrinsic diagram size shared by the renderer and the drag-source payload.
// viewBox wins (it always matches Mermaid's laid-out aspect ratio); percentages are
// never intrinsic. Mirrors the canvas drop handler's own validation.
export function getSvgIntrinsicSize(svg) {
  if (typeof svg !== "string") return null;
  const openTag = svg.match(SVG_OPEN_TAG)?.[0];
  if (!openTag) return null;
  const viewBox = parseViewBox(openTag);
  if (viewBox) return { width: roundDimension(viewBox.width), height: roundDimension(viewBox.height) };
  const width = parseLength(readAttribute(openTag, "width"));
  const height = parseLength(readAttribute(openTag, "height"));
  return width && height ? { width: roundDimension(width), height: roundDimension(height) } : null;
}

function upsertAttribute(openTag, name, value) {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`, "i");
  if (pattern.test(openTag)) return openTag.replace(pattern, `${name}="${value}"`);
  return openTag.replace(/\s*(\/?)>$/, (_, slash) => ` ${name}="${value}"${slash ? " /" : ""}>`);
}

const MAX_WIDTH_ONLY_STYLE = /^\s*max-width\s*:\s*[\d.]+px\s*;?\s*$/i;

function removeMaxWidthOnlyStyle(openTag) {
  const pattern = /\s*\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
  const match = openTag.match(pattern);
  if (!match) return openTag;
  const style = String(match[1] ?? match[2] ?? "");
  return MAX_WIDTH_ONLY_STYLE.test(style) ? openTag.replace(pattern, "") : openTag;
}

// Replace Mermaid's responsive root sizing with concrete intrinsic width/height so the
// SVG renders at its natural size inside `.wf-mermaid-diagram` and can be scrolled
// horizontally (and dragged to the canvas with real dimensions) without clipping.
export function normalizeMermaidSvg(svg) {
  if (typeof svg !== "string") return { svg, width: null, height: null };
  const openTag = svg.match(SVG_OPEN_TAG)?.[0];
  if (!openTag) return { svg, width: null, height: null };
  const intrinsic = getSvgIntrinsicSize(svg);
  if (!intrinsic) return { svg, width: null, height: null };
  let normalizedTag = removeMaxWidthOnlyStyle(openTag);
  normalizedTag = upsertAttribute(normalizedTag, "width", String(intrinsic.width));
  normalizedTag = upsertAttribute(normalizedTag, "height", String(intrinsic.height));
  return {
    svg: svg.replace(openTag, () => normalizedTag),
    width: intrinsic.width,
    height: intrinsic.height,
  };
}

// Share one snapshot between the preview, drag payload and saved diagram.
// Expanding only the viewBox would shrink the drawing on export.
export function prepareDiagramSvg(svg, measuredBounds) {
  if (!svg) return svg;
  const sized = normalizeMermaidSvg(imageMarkup(svg)).svg;
  const tag = sized.match(SVG_OPEN_TAG)?.[0];
  if (!tag) return sized;
  const bounds = measuredBounds ?? measureDiagram(sized);
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
      bounds.width < 0 || bounds.height < 0 || (!bounds.width && !bounds.height)) return sized;
  const size = getSvgIntrinsicSize(sized);
  const box = parseViewBox(tag) || (size && { x: 0, y: 0, ...size });
  const margin = bounds.margin ?? 16;
  const left = Math.min(box?.x ?? Infinity, bounds.x - margin);
  const top = Math.min(box?.y ?? Infinity, bounds.y - margin);
  const right = Math.max(box ? box.x + box.width : -Infinity, bounds.x + bounds.width + margin);
  const bottom = Math.max(box ? box.y + box.height : -Infinity, bounds.y + bounds.height + margin);
  const view = [left, top, right - left, bottom - top].join(' ');
  const expanded = upsertAttribute(tag, 'viewBox', view);
  return normalizeMermaidSvg(sized.replace(tag, () => expanded)).svg;
}

function configureMermaid(mermaid) {
  mermaid.initialize(MERMAID_BASE_CONFIG);
  let resolved = {};
  try {
    resolved = mermaid.mermaidAPI?.getConfig?.() ?? mermaid.getConfig?.() ?? {};
  } catch {
    resolved = {};
  }
  mermaid.initialize(buildMermaidInitializeOptions(resolved));
}

export function renderMermaid(id, source) {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid")
      .then(({ default: mermaid }) => {
        configureMermaid(mermaid);
        return mermaid;
      })
      .catch((error) => {
        mermaidPromise = null;
        throw error;
      });
  }

  return mermaidPromise.then(async (mermaid) => {
    const { svg } = await mermaid.render(id, source);
    return prepareDiagramSvg(svg);
  });
}

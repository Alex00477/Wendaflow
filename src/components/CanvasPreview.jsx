import React from 'react';

export function CanvasPreview({ summary }) {
  const nodes = summary?.nodes || [];
  if (!nodes.length) {
    return (
      <div className="canvas-preview-empty" aria-hidden="true">
        <svg viewBox="0 0 60 40">
          <rect x="12" y="6" width="36" height="28" rx="3" />
          <path d="M25 20h10M30 15v10" />
        </svg>
      </div>
    );
  }
  const minX = Math.min(...nodes.map((n) => n.x));
  const minY = Math.min(...nodes.map((n) => n.y));
  const spanX = Math.max(...nodes.map((n) => n.x + 180)) - minX;
  const spanY = Math.max(...nodes.map((n) => n.y + 90)) - minY;
  const scale = Math.min(270 / Math.max(spanX, 1), 124 / Math.max(spanY, 1));
  const point = (n) => ({
    x: 25 + (270 - spanX * scale) / 2 + (n.x - minX) * scale,
    y: 18 + (124 - spanY * scale) / 2 + (n.y - minY) * scale,
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return (
    <svg className="canvas-miniature" viewBox="0 0 320 160" aria-hidden="true">
      {nodes.map((n) => {
        const parent = byId.get(n.parentId);
        if (!parent) return null;
        const a = point(parent);
        const b = point(n);
        return (
          <path
            key={'e' + n.id}
            d={`M${a.x + 140 * scale} ${a.y + 30 * scale}C${(a.x + b.x) / 2 + 70 * scale} ${a.y + 30 * scale} ${(a.x + b.x) / 2} ${b.y + 30 * scale} ${b.x} ${b.y + 30 * scale}`}
          />
        );
      })}
      {nodes.map((n) => {
        const p = point(n);
        const w = Math.max(10, 140 * scale);
        const h = Math.max(7, 60 * scale);
        const font = Math.min(9, Math.max(5, 20 * scale));
        return (
          <g key={n.id}>
            <rect className={'mini-' + n.type} x={p.x} y={p.y} width={w} height={h} rx={Math.min(4, 8 * scale)} />
            {w > 20 && (
              <text className={'mini-label-' + n.type} x={p.x + 3} y={p.y + h / 2} fontSize={font} dominantBaseline="middle">
                {(n.label || '').slice(0, Math.max(1, Math.floor((w - 6) / font)))}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

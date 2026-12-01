/**
 * Canvas rendering. One code path paints the editor, Home thumbnails, present
 * mode and exported images, so what you see is what you export.
 */
import {
  findLayer,
  layerPath,
  TYPE_GLYPH,
  isContainer,
} from './model.js';
import { boundsOfLayers, layerCorners, layerCenter } from './geometry.js';
import { fontOf, textLayout, lineHeightOf, textPadding } from './text.js';
import { withAlpha } from './utils.js';

export const ACCENT = '#7b61ff';
export const GUIDE = '#ff7a59';

/* ------------------------------------------------------------------- images */

const imageCache = new Map();
let imageLoadHandler = null;

export function setImageLoadHandler(fn) {
  imageLoadHandler = fn;
}

function resolveImage(file, id) {
  const src = file.images && file.images[id];
  if (!src) return null;
  let entry = imageCache.get(id);
  if (!entry || entry.src !== src) {
    const img = new Image();
    entry = { src, img, ready: false, failed: false };
    img.onload = () => {
      entry.ready = true;
      if (imageLoadHandler) imageLoadHandler();
    };
    img.onerror = () => {
      entry.failed = true;
    };
    img.src = src;
    imageCache.set(id, entry);
  }
  return entry.ready ? entry.img : null;
}

export function forgetImage(id) {
  imageCache.delete(id);
}

/* -------------------------------------------------------------- coordinates */

export function screenToPage(view, sx, sy) {
  return { x: (sx - view.x) / view.zoom, y: (sy - view.y) / view.zoom };
}

export function pageToScreen(view, px, py) {
  return { x: px * view.zoom + view.x, y: py * view.zoom + view.y };
}

/* -------------------------------------------------------------------- paths */

export function roundRectPath(ctx, box, radius = 0) {
  const r = Math.max(0, Math.min(radius || 0, box.w / 2, box.h / 2));
  ctx.beginPath();
  if (!r) {
    ctx.rect(box.x, box.y, box.w, box.h);
    return;
  }
  ctx.moveTo(box.x + r, box.y);
  ctx.arcTo(box.x + box.w, box.y, box.x + box.w, box.y + box.h, r);
  ctx.arcTo(box.x + box.w, box.y + box.h, box.x, box.y + box.h, r);
  ctx.arcTo(box.x, box.y + box.h, box.x, box.y, r);
  ctx.arcTo(box.x, box.y, box.x + box.w, box.y, r);
  ctx.closePath();
}

function gradientFor(ctx, layer) {
  const { angle, stops } = layer.fill;
  const c = layerCenter(layer);
  const a = ((angle || 0) * Math.PI) / 180;
  const reach = (Math.abs(layer.w * Math.cos(a)) + Math.abs(layer.h * Math.sin(a))) / 2;
  const dx = Math.cos(a) * reach;
  const dy = Math.sin(a) * reach;
  const grad = ctx.createLinearGradient(c.x - dx, c.y - dy, c.x + dx, c.y + dy);
  const list = stops && stops.length ? stops : [{ color: '#ffffff', opacity: 1 }];
  list.forEach((stop, index) => {
    const offset = list.length === 1 ? 0 : index / (list.length - 1);
    grad.addColorStop(offset, withAlpha(stop.color, stop.opacity == null ? 1 : stop.opacity));
  });
  return grad;
}

function paintFill(ctx, layer, file) {
  const fill = layer.fill;
  if (!fill || fill.type === 'none') return;
  if (fill.type === 'image') {
    const img = resolveImage(file, fill.imageId);
    if (img) {
      ctx.save();
      roundRectPath(ctx, layer, layer.radius);
      ctx.clip();
      if (fill.imageMode === 'stretch') {
        ctx.drawImage(img, layer.x, layer.y, layer.w, layer.h);
      } else {
        const scale = Math.max(layer.w / img.width, layer.h / img.height) * (fill.imageScale || 1);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(
          img,
          layer.x + (layer.w - dw) / 2 + (fill.imageX || 0),
          layer.y + (layer.h - dh) / 2 + (fill.imageY || 0),
          dw,
          dh,
        );
      }
      ctx.restore();
      return;
    }
    // Image hasn't decoded yet — draw a soft placeholder rather than nothing.
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    roundRectPath(ctx, layer, layer.radius);
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.fillStyle = fill.type === 'gradient' ? gradientFor(ctx, layer) : fill.color;
  roundRectPath(ctx, layer, layer.radius);
  ctx.fill();
}

function paintStroke(ctx, layer, shape = 'box') {
  const s = layer.stroke;
  if (!s || !s.enabled || !(s.width > 0)) return;
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.lineWidth = s.width;
  ctx.lineCap = s.cap === 'square' ? 'butt' : 'round';
  ctx.lineJoin = 'round';
  if (s.style === 'dashed') ctx.setLineDash([Math.max(1, s.dash || 4), Math.max(1, (s.dash || 4) * 0.8)]);
  else ctx.setLineDash([]);

  if (layer.type === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse(
      layer.x + layer.w / 2,
      layer.y + layer.h / 2,
      Math.max(0.5, layer.w / 2 - s.width / 2),
      Math.max(0.5, layer.h / 2 - s.width / 2),
      0,
      0,
      Math.PI * 2,
    );
    ctx.stroke();
  } else if (shape === 'box') {
    roundRectPath(ctx, layer, layer.radius);
    ctx.stroke();
  }
  ctx.restore();
}

function polygonPath(ctx, layer, sides) {
  const cx = layer.x + layer.w / 2;
  const cy = layer.y + layer.h / 2;
  const rx = layer.w / 2;
  const ry = layer.h / 2;
  ctx.beginPath();
  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2 - Math.PI / 2;
    const px = cx + Math.cos(angle) * rx;
    const py = cy + Math.sin(angle) * ry;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function starPath(ctx, layer) {
  const cx = layer.x + layer.w / 2;
  const cy = layer.y + layer.h / 2;
  const rx = layer.w / 2;
  const ry = layer.h / 2;
  const points = Math.max(3, layer.points || 5);
  const inner = Math.min(0.95, Math.max(0.1, layer.innerRadius == null ? 0.5 : layer.innerRadius));
  ctx.beginPath();
  for (let i = 0; i < points * 2; i += 1) {
    const angle = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    const factor = i % 2 === 0 ? 1 : inner;
    const px = cx + Math.cos(angle) * rx * factor;
    const py = cy + Math.sin(angle) * ry * factor;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/* --------------------------------------------------------------- text paint */

function drawSpacedLine(ctx, text, x, y, spacing) {
  let cursor = x;
  for (const char of text) {
    ctx.fillText(char, cursor, y);
    cursor += ctx.measureText(char).width + spacing;
  }
}

function paintTextLines(ctx, layer, lines) {
  const spacing = layer.text.letterSpacing || 0;
  ctx.font = fontOf(layer);
  ctx.textBaseline = 'top';
  ctx.fillStyle = layer.fill && layer.fill.type !== 'none' ? layer.fill.color : '#15151c';
  for (const line of lines) {
    if (!line.text) continue;
    if (spacing) drawSpacedLine(ctx, line.text, line.x, line.y, spacing);
    else ctx.fillText(line.text, line.x, line.y);
  }
}

/* ------------------------------------------------------------------- shapes */

function paintShape(ctx, layer, file, opts) {
  switch (layer.type) {
    case 'group':
      break;
    case 'frame':
      paintFill(ctx, layer, file);
      paintStroke(ctx, layer);
      if (layer.isComponent) paintComponentMarkers(ctx, layer);
      break;
    case 'ellipse': {
      const hasFill = layer.fill && layer.fill.type !== 'none';
      if (hasFill && layer.fill.type === 'image') {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(layer.x + layer.w / 2, layer.y + layer.h / 2, layer.w / 2, layer.h / 2, 0, 0, Math.PI * 2);
        ctx.clip();
        const inner = { ...layer, radius: 0 };
        paintFill(ctx, inner, file);
        ctx.restore();
      } else if (hasFill) {
        ctx.beginPath();
        ctx.ellipse(layer.x + layer.w / 2, layer.y + layer.h / 2, layer.w / 2, layer.h / 2, 0, 0, Math.PI * 2);
        ctx.fillStyle = layer.fill.type === 'gradient' ? gradientFor(ctx, layer) : layer.fill.color;
        ctx.fill();
      }
      paintStroke(ctx, layer);
      break;
    }
    case 'star': {
      starPath(ctx, layer);
      if (layer.fill && layer.fill.type !== 'none') {
        ctx.fillStyle = layer.fill.type === 'gradient' ? gradientFor(ctx, layer) : layer.fill.color;
        ctx.fill();
      }
      paintStroke(ctx, layer, 'none');
      if (layer.stroke && layer.stroke.enabled) {
        starPath(ctx, layer);
        ctx.strokeStyle = layer.stroke.color;
        ctx.lineWidth = layer.stroke.width;
        ctx.stroke();
      }
      break;
    }
    case 'polygon': {
      polygonPath(ctx, layer, Math.max(3, Math.min(12, layer.sides || 6)));
      if (layer.fill && layer.fill.type !== 'none') {
        ctx.fillStyle = layer.fill.type === 'gradient' ? gradientFor(ctx, layer) : layer.fill.color;
        ctx.fill();
      }
      if (layer.stroke && layer.stroke.enabled) {
        polygonPath(ctx, layer, Math.max(3, Math.min(12, layer.sides || 6)));
        ctx.strokeStyle = layer.stroke.color;
        ctx.lineWidth = layer.stroke.width;
        ctx.stroke();
      }
      break;
    }
    case 'line':
    case 'arrow':
      paintLine(ctx, layer);
      break;
    case 'text':
      paintTextLines(ctx, layer, textLayout(layer));
      break;
    case 'sticky':
      paintFill(ctx, layer, file);
      paintStroke(ctx, layer);
      paintTextLines(ctx, layer, textLayout(layer));
      break;
    case 'stroke':
      paintStrokeLayer(ctx, layer);
      break;
    case 'connector':
      paintConnector(ctx, layer, opts);
      break;
    case 'instance':
      paintInstance(ctx, layer, file, opts);
      break;
    default:
      paintFill(ctx, layer, file);
      paintStroke(ctx, layer);
  }
}

function paintLine(ctx, layer) {
  const s = layer.stroke || {};
  ctx.save();
  ctx.strokeStyle = s.color || '#15151c';
  ctx.lineWidth = s.width || 2;
  ctx.lineCap = s.cap === 'square' ? 'butt' : 'round';
  if (s.style === 'dashed') ctx.setLineDash([Math.max(1, s.dash || 4), Math.max(1, (s.dash || 4) * 0.8)]);
  const { x1, y1, x2, y2 } = layer.line;
  const ax = layer.x + x1 * layer.w;
  const ay = layer.y + y1 * layer.h;
  const bx = layer.x + x2 * layer.w;
  const by = layer.y + y2 * layer.h;
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();

  if (layer.type === 'arrow') {
    const angle = Math.atan2(by - ay, bx - ax);
    const size = Math.max(8, (s.width || 2) * 4);
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx - Math.cos(angle - 0.4) * size, by - Math.sin(angle - 0.4) * size);
    ctx.moveTo(bx, by);
    ctx.lineTo(bx - Math.cos(angle + 0.4) * size, by - Math.sin(angle + 0.4) * size);
    ctx.stroke();
  }
  ctx.restore();
}

function paintStrokeLayer(ctx, layer) {
  const pts = layer.strokePoints || [];
  if (pts.length < 2) return;
  const s = layer.stroke || {};
  ctx.save();
  ctx.strokeStyle = s.color || '#15151c';
  ctx.lineWidth = s.width || 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const midX = (prev.x + curr.x) / 2;
    const midY = (prev.y + curr.y) / 2;
    ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

function paintConnector(ctx, layer, opts) {
  const page = opts && opts.page;
  if (!page) return;
  const from = layer.fromId ? findLayer(page, layer.fromId) : null;
  const to = layer.toId ? findLayer(page, layer.toId) : null;
  if (!from || !to) return;
  const a = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
  const b = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
  const s = layer.stroke || {};
  ctx.save();
  ctx.strokeStyle = s.color || GUIDE;
  ctx.lineWidth = s.width || 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const size = 10;
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - Math.cos(angle - 0.4) * size, b.y - Math.sin(angle - 0.4) * size);
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - Math.cos(angle + 0.4) * size, b.y - Math.sin(angle + 0.4) * size);
  ctx.stroke();
  ctx.restore();
}

function paintComponentMarkers(ctx, layer) {
  ctx.save();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  const pts = layerCorners(layer);
  for (const p of pts) {
    ctx.beginPath();
    ctx.moveTo(p.x - 4, p.y);
    ctx.lineTo(p.x + 4, p.y);
    ctx.moveTo(p.x, p.y - 4);
    ctx.lineTo(p.x, p.y + 4);
    ctx.stroke();
  }
  ctx.restore();
}

function paintInstance(ctx, layer, file, opts) {
  const page = opts && opts.page;
  const main = page && layer.componentId ? findLayer(page, layer.componentId) : null;
  if (!main) {
    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(layer.x, layer.y, layer.w, layer.h);
    ctx.restore();
    return;
  }
  const sx = layer.w / (main.w || 1);
  const sy = layer.h / (main.h || 1);
  ctx.save();
  ctx.beginPath();
  ctx.rect(layer.x, layer.y, layer.w, layer.h);
  ctx.clip();
  ctx.translate(layer.x, layer.y);
  ctx.scale(sx, sy);
  ctx.translate(-main.x, -main.y);
  const cloned = { ...main, rotation: 0, flipX: false, flipY: false };
  drawOne(ctx, cloned, file, opts);
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.strokeRect(layer.x, layer.y, layer.w, layer.h);
  ctx.restore();
}

/* -------------------------------------------------------------------- layers */

function applyLayerTransform(ctx, layer) {
  const c = layerCenter(layer);
  if (layer.rotation) {
    ctx.translate(c.x, c.y);
    ctx.rotate((layer.rotation * Math.PI) / 180);
    ctx.translate(-c.x, -c.y);
  }
  if (layer.flipX || layer.flipY) {
    ctx.translate(c.x, c.y);
    ctx.scale(layer.flipX ? -1 : 1, layer.flipY ? -1 : 1);
    ctx.translate(-c.x, -c.y);
  }
}

export function drawOne(ctx, layer, file, opts = {}) {
  if (!layer.visible) return;
  ctx.save();
  ctx.globalAlpha *= layer.opacity == null ? 1 : layer.opacity;
  applyLayerTransform(ctx, layer);

  if (layer.shadow && layer.shadow.enabled) {
    ctx.shadowColor = layer.shadow.color || 'rgba(0,0,0,0.25)';
    ctx.shadowBlur = layer.shadow.blur || 0;
    ctx.shadowOffsetX = layer.shadow.x || 0;
    ctx.shadowOffsetY = layer.shadow.y || 0;
  }
  if (layer.blur) ctx.filter = `blur(${layer.blur}px)`;

  paintShape(ctx, layer, file, opts);

  if (layer.children && layer.children.length) {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.filter = 'none';
    if (layer.type === 'frame' && layer.clipContent) {
      ctx.save();
      roundRectPath(ctx, layer, layer.radius);
      ctx.clip();
      drawLayerTree(ctx, layer.children, file, opts);
      ctx.restore();
    } else {
      drawLayerTree(ctx, layer.children, file, opts);
    }
  }
  ctx.restore();
}

export function drawLayerTree(ctx, layers, file, opts = {}) {
  for (const layer of layers || []) drawOne(ctx, layer, file, opts);
}

/* -------------------------------------------------------------------- scene */

function drawDotGrid(ctx, view, width, height, rect) {
  const step = 24;
  const startX = Math.floor(rect.x / step) * step;
  const startY = Math.floor(rect.y / step) * step;
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  const size = 1.2 / view.zoom;
  for (let x = startX; x < rect.x + rect.w; x += step) {
    for (let y = startY; y < rect.y + rect.h; y += step) {
      ctx.fillRect(x, y, size, size);
    }
  }
  ctx.restore();
}

function drawPixelGrid(ctx, zoom, rect) {
  const step = 1;
  const startX = Math.floor(rect.x / step) * step;
  const startY = Math.floor(rect.y / step) * step;
  ctx.save();
  ctx.lineWidth = 1 / zoom;
  ctx.strokeStyle = 'rgba(123,97,255,0.18)';
  ctx.beginPath();
  for (let x = startX; x < rect.x + rect.w; x += step) {
    ctx.moveTo(x, rect.y);
    ctx.lineTo(x, rect.y + rect.h);
  }
  for (let y = startY; y < rect.y + rect.h; y += step) {
    ctx.moveTo(rect.x, y);
    ctx.lineTo(rect.x + rect.w, y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawGuides(ctx, file, view) {
  if (!file.guides || !file.guides.length) return;
  ctx.save();
  ctx.strokeStyle = GUIDE;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  for (const guide of file.guides) {
    ctx.beginPath();
    if (guide.axis === 'x') {
      const p = pageToScreen(view, guide.pos, 0);
      ctx.moveTo(p.x, 0);
      ctx.lineTo(p.x, ctx.canvas.height);
    } else {
      const p = pageToScreen(view, 0, guide.pos);
      ctx.moveTo(0, p.y);
      ctx.lineTo(ctx.canvas.width, p.y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawRulers(ctx, view, width, height, selectionBox) {
  const size = 18;
  ctx.save();
  ctx.fillStyle = '#101017';
  ctx.fillRect(0, 0, width, size);
  ctx.fillRect(0, 0, size, height);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, size + 0.5);
  ctx.lineTo(width, size + 0.5);
  ctx.moveTo(size + 0.5, 0);
  ctx.lineTo(size + 0.5, height);
  ctx.stroke();

  const candidates = [10, 25, 50, 100, 250, 500, 1000, 2500];
  let stepStep = 100;
  for (const candidate of candidates) {
    if (candidate * view.zoom >= 56) {
      stepStep = candidate;
      break;
    }
  }

  ctx.fillStyle = 'rgba(255,255,255,0.42)';
  ctx.font = '9px -apple-system, system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';

  const startPageX = Math.floor(-view.x / view.zoom / stepStep) * stepStep;
  const endPageX = (width - view.x) / view.zoom;
  for (let px = startPageX; px <= endPageX; px += stepStep) {
    const sx = px * view.zoom + view.x;
    if (sx < size) continue;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, size);
    ctx.stroke();
    ctx.fillText(String(px), sx + 3, 3);
  }

  const startPageY = Math.floor(-view.y / view.zoom / stepStep) * stepStep;
  const endPageY = (height - view.y) / view.zoom;
  for (let py = startPageY; py <= endPageY; py += stepStep) {
    const sy = py * view.zoom + view.y;
    if (sy < size) continue;
    ctx.beginPath();
    ctx.moveTo(0, sy);
    ctx.lineTo(size, sy);
    ctx.stroke();
    ctx.save();
    ctx.translate(3, sy + 3);
    ctx.fillText(String(py), 0, 0);
    ctx.restore();
  }

  if (selectionBox) {
    ctx.fillStyle = 'rgba(123,97,255,0.22)';
    const x1 = selectionBox.x * view.zoom + view.x;
    const x2 = (selectionBox.x + selectionBox.w) * view.zoom + view.x;
    const y1 = selectionBox.y * view.zoom + view.y;
    const y2 = (selectionBox.y + selectionBox.h) * view.zoom + view.y;
    ctx.fillRect(Math.max(size, x1), 0, Math.max(0, Math.min(width, x2) - Math.max(size, x1)), size);
    ctx.fillRect(0, Math.max(size, y1), size, Math.max(0, Math.min(height, y2) - Math.max(size, y1)));
  }
  ctx.restore();
}

function drawSelection(ctx, layers, view, opts) {
  if (!layers.length) return;
  const zoom = view.zoom;
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = ACCENT;

  for (const layer of layers) {
    const pts = layerCorners(layer).map((p) => pageToScreen(view, p.x, p.y));
    ctx.beginPath();
    pts.forEach((p, index) => (index ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
  }

  let corners;
  if (layers.length === 1) {
    corners = layerCorners(layers[0]).map((p) => pageToScreen(view, p.x, p.y));
  } else {
    const box = boundsOfLayers(layers);
    const tl = pageToScreen(view, box.x, box.y);
    const br = pageToScreen(view, box.x + box.w, box.y + box.h);
    corners = [
      { x: tl.x, y: tl.y },
      { x: br.x, y: tl.y },
      { x: br.x, y: br.y },
      { x: tl.x, y: br.y },
    ];
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    corners.forEach((p, index) => (index ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (!opts.hideHandles) {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.5;
    for (const p of corners) {
      ctx.beginPath();
      ctx.rect(p.x - 4.5, p.y - 4.5, 9, 9);
      ctx.fill();
      ctx.stroke();
    }
    // Rotation handle above the top edge.
    const topMid = { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 };
    const bottomMid = { x: (corners[3].x + corners[2].x) / 2, y: (corners[3].y + corners[2].y) / 2 };
    const len = Math.hypot(topMid.x - bottomMid.x, topMid.y - bottomMid.y) || 1;
    const outX = topMid.x + ((topMid.x - bottomMid.x) / len) * 22;
    const outY = topMid.y + ((topMid.y - bottomMid.y) / len) * 22;
    ctx.beginPath();
    ctx.moveTo(topMid.x, topMid.y);
    ctx.lineTo(outX, outY);
    ctx.strokeStyle = withAlpha(ACCENT, 0.7);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(outX, outY, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = ACCENT;
    ctx.stroke();
  }

  // Size badge under the selection.
  if (opts.showBadge !== false) {
    const box = boundsOfLayers(layers);
    const right = pageToScreen(view, box.x + box.w, box.y + box.h);
    const label = `${Math.round(box.w)} × ${Math.round(box.h)}`;
    ctx.font = '600 11px -apple-system, system-ui, sans-serif';
    const textWidth = ctx.measureText(label).width;
    const bw = textWidth + 14;
    const bh = 20;
    const bx = Math.min(Math.max(4, right.x - bw / 2), ctx.canvas.width / (window.devicePixelRatio || 1) - bw - 4);
    const by = right.y + 10;
    ctx.fillStyle = ACCENT;
    roundRectPath(ctx, { x: bx, y: by, w: bw, h: bh }, 6);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + 7, by + bh / 2 + 0.5);
  }
  ctx.restore();
}

function drawCommentPins(ctx, file, view, activeId) {
  if (!file.comments || !file.comments.length) return;
  ctx.save();
  file.comments.forEach((comment, index) => {
    if (comment.resolved && comment.id !== activeId) return;
    const p = pageToScreen(view, comment.x, comment.y);
    const radius = 13;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = comment.id === activeId ? GUIDE : comment.resolved ? '#52525f' : ACCENT;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 11px -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(index + 1), p.x, p.y + 0.5);
    ctx.textAlign = 'left';
  });
  ctx.restore();
}

function drawSnapGuides(ctx, guides, view) {
  if (!guides || !guides.length) return;
  ctx.save();
  ctx.strokeStyle = GUIDE;
  ctx.lineWidth = 1;
  for (const guide of guides) {
    ctx.beginPath();
    if (guide.axis === 'x') {
      const a = pageToScreen(view, guide.pos, guide.from);
      const b = pageToScreen(view, guide.pos, guide.to);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    } else {
      const a = pageToScreen(view, guide.from, guide.pos);
      const b = pageToScreen(view, guide.to, guide.pos);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Paint a whole editor frame.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} options
 */
export function drawScene(ctx, options) {
  const {
    file,
    page,
    view,
    width,
    height,
    dpr = 1,
    selectionLayers = [],
    marquee = null,
    snapGuides = null,
    hoverId = null,
    showGrid = false,
    showRulers = false,
    activeCommentId = null,
    linkLines = null,
    showComments = true,
  } = options;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#0b0b0f';
  ctx.fillRect(0, 0, width, height);
  if (!file || !page) return;

  const visible = {
    x: -view.x / view.zoom,
    y: -view.y / view.zoom,
    w: width / view.zoom,
    h: height / view.zoom,
  };

  ctx.save();
  ctx.translate(view.x, view.y);
  ctx.scale(view.zoom, view.zoom);

  if (file.type === 'board') {
    ctx.fillStyle = file.canvas.background || '#141420';
    ctx.fillRect(visible.x, visible.y, visible.w, visible.h);
    drawDotGrid(ctx, view, width, height, visible);
  } else {
    const artboard = { x: 0, y: 0, w: file.canvas.width, h: file.canvas.height };
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = file.canvas.background || '#ffffff';
    ctx.fillRect(artboard.x, artboard.y, artboard.w, artboard.h);
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 1 / view.zoom;
    ctx.strokeRect(artboard.x, artboard.y, artboard.w, artboard.h);
    if (showGrid && view.zoom >= 4) drawPixelGrid(ctx, view.zoom, artboard);
  }

  drawLayerTree(ctx, page.layers, file, { page });

  if (hoverId) {
    const hovered = findLayer(page, hoverId);
    if (hovered && !selectionLayers.some((l) => l.id === hoverId)) {
      const pts = layerCorners(hovered).map((p) => pageToScreen(view, p.x, p.y));
      ctx.save();
      ctx.strokeStyle = withAlpha(ACCENT, 0.7);
      ctx.lineWidth = 1;
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore();

  // ---- screen-space overlays
  if (snapGuides) drawSnapGuides(ctx, snapGuides, view);
  if (showComments) drawCommentPins(ctx, file, view, activeCommentId);
  if (linkLines && linkLines.length) {
    ctx.save();
    ctx.strokeStyle = GUIDE;
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;
    for (const link of linkLines) {
      const a = pageToScreen(view, link.a.x, link.a.y);
      const b = pageToScreen(view, link.b.x, link.b.y);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }
  drawGuides(ctx, file, view);

  if (selectionLayers.length) drawSelection(ctx, selectionLayers, view, {});

  if (marquee) {
    const a = pageToScreen(view, marquee.x, marquee.y);
    const b = pageToScreen(view, marquee.x + marquee.w, marquee.y + marquee.h);
    ctx.save();
    ctx.fillStyle = withAlpha(ACCENT, 0.12);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1;
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.restore();
  }

  if (showRulers) {
    const box = selectionLayers.length ? boundsOfLayers(selectionLayers) : null;
    drawRulers(ctx, view, width, height, box);
  }
}

/* ------------------------------------------------------------------ exports */

export function renderFrameToCanvas(file, page, frame, scale = 2) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(frame.w * scale));
  canvas.height = Math.max(1, Math.round(frame.h * scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.translate(-frame.x, -frame.y);

  const target = { ...frame, rotation: 0, flipX: false, flipY: false, opacity: 1 };
  if (!target.fill || target.fill.type === 'none') {
    ctx.fillStyle = file.canvas.background || '#ffffff';
    ctx.fillRect(frame.x, frame.y, frame.w, frame.h);
  }
  drawOne(ctx, target, file, { page });
  return canvas;
}

/* ------------------------------------------------------- exporting selections */

/**
 * The outermost layers of a selection, plus the box that just holds them.
 * A layer whose parent is selected too is left out, so nothing is drawn twice.
 */
export function selectionBox(page, layers) {
  const list = (layers || []).filter((layer) => layer && layer.visible);
  if (!list.length) return null;
  const selected = new Set(list.map((layer) => layer.id));
  const roots = list.filter((layer) => {
    const path = page ? layerPath(page, layer.id) : [];
    return !path.slice(0, -1).some((ancestor) => selected.has(ancestor.id));
  });
  if (!roots.length) return null;
  const label = roots.length === 1 ? roots[0].name : `${roots.length} layers`;
  return { roots, box: boundsOfLayers(roots), label };
}

/**
 * Any selection — shapes, groups, notes or a mix — rendered into an image cut to
 * its own edges. A layer nested in a clipping frame is clipped by that frame, so
 * the image looks exactly like the canvas does.
 */
export function renderSelectionToCanvas(file, page, layers, scale = 2) {
  const target = selectionBox(page, layers);
  if (!target) return null;
  const { box, roots } = target;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(box.w * scale));
  canvas.height = Math.max(1, Math.round(box.h * scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.translate(-box.x, -box.y);

  for (const layer of roots) {
    const ancestors = layerPath(page, layer.id).slice(0, -1);
    ctx.save();
    for (const ancestor of ancestors) {
      if (!ancestor.clipContent) continue;
      ctx.beginPath();
      ctx.rect(ancestor.x, ancestor.y, ancestor.w, ancestor.h);
      ctx.clip();
    }
    drawOne(ctx, layer, file, { page });
    ctx.restore();
  }
  return canvas;
}

/** Fit the file onto a small canvas for Home cards. */
export function renderThumbnail(file, canvasEl) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssWidth = canvasEl.clientWidth || 220;
  const cssHeight = canvasEl.clientHeight || 150;
  canvasEl.width = Math.max(1, Math.round(cssWidth * dpr));
  canvasEl.height = Math.max(1, Math.round(cssHeight * dpr));
  const ctx = canvasEl.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  const page = file.pages && file.pages[0];
  const background = file.type === 'board' ? file.canvas.background || '#141420' : '#12121a';
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, cssWidth, cssHeight);
  if (!page) return;

  const box = page.layers.length
    ? boundsOfLayers(page.layers)
    : { x: 0, y: 0, w: file.canvas.width, h: file.canvas.height };
  const pad = 12;
  const zoom = Math.min(
    (cssWidth - pad * 2) / Math.max(1, box.w),
    (cssHeight - pad * 2) / Math.max(1, box.h),
  );
  const offsetX = (cssWidth - box.w * zoom) / 2 - box.x * zoom;
  const offsetY = (cssHeight - box.h * zoom) / 2 - box.y * zoom;

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(zoom, zoom);
  if (file.type !== 'board') {
    ctx.fillStyle = file.canvas.background || '#ffffff';
    ctx.fillRect(0, 0, file.canvas.width, file.canvas.height);
  }
  drawLayerTree(ctx, page.layers, file, { page });
  ctx.restore();
}

/** A tiny canvas snapshot of the canvas — used by version history previews. */
export function renderVersionPreview(data, canvasEl) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = canvasEl.clientWidth || 160;
  const height = canvasEl.clientHeight || 100;
  canvasEl.width = Math.round(width * dpr);
  canvasEl.height = Math.round(height * dpr);
  const ctx = canvasEl.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#12121a';
  ctx.fillRect(0, 0, width, height);
  const page = data.pages && data.pages[0];
  if (!page) return;
  const box = page.layers.length ? boundsOfLayers(page.layers) : { x: 0, y: 0, w: 390, h: 844 };
  const zoom = Math.min((width - 16) / Math.max(1, box.w), (height - 16) / Math.max(1, box.h));
  ctx.save();
  ctx.translate((width - box.w * zoom) / 2 - box.x * zoom, (height - box.h * zoom) / 2 - box.y * zoom);
  ctx.scale(zoom, zoom);
  drawLayerTree(ctx, page.layers, data, { page });
  ctx.restore();
}

export { TYPE_GLYPH, isContainer, lineHeightOf, textPadding };

/**
 * Geometry: transforms, hit testing, snapping, alignment and arrangement.
 * Layers keep absolute page coordinates, so every operation works on boxes in
 * page space — no parent-space maths anywhere.
 */
import { shiftTree, layerPath } from './model.js';

const RAD = Math.PI / 180;

export function rotatePoint(x, y, cx, cy, deg) {
  if (!deg) return { x, y };
  const a = deg * RAD;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = x - cx;
  const dy = y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

export function layerCenter(layer) {
  return { x: layer.x + layer.w / 2, y: layer.y + layer.h / 2 };
}

export function layerCorners(layer) {
  const c = layerCenter(layer);
  const pts = [
    { x: layer.x, y: layer.y },
    { x: layer.x + layer.w, y: layer.y },
    { x: layer.x + layer.w, y: layer.y + layer.h },
    { x: layer.x, y: layer.y + layer.h },
  ];
  return layer.rotation ? pts.map((p) => rotatePoint(p.x, p.y, c.x, c.y, layer.rotation)) : pts;
}

export function layerAABB(layer) {
  const pts = layerCorners(layer);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

export function unionBoxes(boxes) {
  if (!boxes.length) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function boundsOfLayers(layers) {
  return unionBoxes(layers.map(layerAABB));
}

export function boxContains(box, x, y) {
  return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
}

export function boxesOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function normalizeBox(a, b) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}

/* ---------------------------------------------------------------- hit testing */

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  if (len === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function hitLayer(layer, x, y) {
  if (layer.type === 'stroke') {
    const pts = layer.strokePoints || [];
    if (!pts.length) return false;
    const tolerance = Math.max(6, (layer.stroke?.width || 3) / 2 + 4);
    for (let i = 0; i < pts.length - 1; i += 1) {
      if (distanceToSegment(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <= tolerance / 2) return true;
    }
    return false;
  }
  const c = layerCenter(layer);
  const p = layer.rotation ? rotatePoint(x, y, c.x, c.y, -layer.rotation) : { x, y };
  return p.x >= layer.x && p.x <= layer.x + layer.w && p.y >= layer.y && p.y <= layer.y + layer.h;
}

/**
 * Layers under a point, topmost first. Children come before their container so
 * clicking inside a frame picks the child and not the frame.
 */
export function hitTestLayers(layers, x, y, out = [], limit = 40) {
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const layer = layers[i];
    if (!layer.visible) continue;
    if (layer.children && layer.children.length && hitLayer(layer, x, y)) {
      hitTestLayers(layer.children, x, y, out, limit);
    }
    if (layer.locked) continue;
    if (hitLayer(layer, x, y)) {
      out.push(layer);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function pickAt(page, x, y) {
  return hitTestLayers(page.layers, x, y, []);
}

/** The group that should be selected when a nested layer is clicked. */
export function selectableAncestor(page, layerId) {
  const path = layerPath(page, layerId);
  if (!path.length) return null;
  const groups = path.filter((l) => l.type === 'group');
  return groups.length ? groups[0] : path[path.length - 1];
}

export function marqueeHit(page, box) {
  const ids = [];
  for (const layer of page.layers) {
    if (!layer.visible || layer.locked) continue;
    if (boxesOverlap(layerAABB(layer), box)) ids.push(layer.id);
  }
  return ids;
}

/* ------------------------------------------------------------------ transforms */

export function shiftSelf(layer, dx, dy) {
  if (!dx && !dy) return;
  layer.x += dx;
  layer.y += dy;
  if (layer.strokePoints) layer.strokePoints = layer.strokePoints.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

export function moveTreeTo(layer, x, y) {
  const box = layerAABB(layer);
  shiftTree(layer, x - box.x, y - box.y);
}

export function rotateTree(layer, cx, cy, delta) {
  const c = layerCenter(layer);
  const moved = rotatePoint(c.x, c.y, cx, cy, delta);
  shiftSelf(layer, moved.x - c.x, moved.y - c.y);
  layer.rotation = ((layer.rotation || 0) + delta) % 360;
  if (layer.type === 'connector') return;
  if (layer.children) for (const child of layer.children) rotateTree(child, cx, cy, delta);
}

export function flipTree(layer, axis) {
  const box = layerAABB(layer);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  flipTreeAround(layer, axis, cx, cy);
}

function flipTreeAround(layer, axis, cx, cy) {
  if (layer.type === 'connector') return;
  const c = layerCenter(layer);
  if (axis === 'x') {
    shiftSelf(layer, 2 * (cx - c.x), 0);
    layer.flipX = !layer.flipX;
  } else {
    shiftSelf(layer, 0, 2 * (cy - c.y));
    layer.flipY = !layer.flipY;
  }
  if (layer.children) for (const child of layer.children) flipTreeAround(child, axis, cx, cy);
}

export function rescaleTree(layer, origin, next, sx, sy) {
  if (layer.type === 'connector') return;
  const relX = (layer.x - origin.x) * sx;
  const relY = (layer.y - origin.y) * sy;
  layer.x = next.x + relX;
  layer.y = next.y + relY;
  layer.w = Math.max(1, layer.w * sx);
  layer.h = Math.max(1, layer.h * sy);
  if (layer.strokePoints) {
    layer.strokePoints = layer.strokePoints.map((p) => ({
      x: next.x + (p.x - origin.x) * sx,
      y: next.y + (p.y - origin.y) * sy,
    }));
  }
  if (layer.children) for (const child of layer.children) rescaleTree(child, origin, next, sx, sy);
}

/** Set a layer's box, scaling any children along with it. */
export function setLayerBox(layer, box) {
  const oldX = layer.x;
  const oldY = layer.y;
  const oldW = layer.w || 1;
  const oldH = layer.h || 1;
  const x = box.x == null ? oldX : box.x;
  const y = box.y == null ? oldY : box.y;
  const w = Math.max(1, box.w == null ? oldW : box.w);
  const h = Math.max(1, box.h == null ? oldH : box.h);
  const sx = w / oldW;
  const sy = h / oldH;

  if ((sx !== 1 || sy !== 1) && layer.children && layer.children.length) {
    for (const child of layer.children) {
      rescaleTree(child, { x: oldX, y: oldY }, { x, y }, sx, sy);
    }
  }
  if ((sx !== 1 || sy !== 1) && layer.strokePoints && layer.strokePoints.length) {
    layer.strokePoints = layer.strokePoints.map((p) => ({
      x: x + (p.x - oldX) * sx,
      y: y + (p.y - oldY) * sy,
    }));
  }
  layer.x = x;
  layer.y = y;
  layer.w = w;
  layer.h = h;
  return layer;
}

/* -------------------------------------------------------------------- snapping */

export function snapBox(box, targets, threshold = 6) {
  const selfV = [box.x, box.x + box.w / 2, box.x + box.w];
  const selfH = [box.y, box.y + box.h / 2, box.y + box.h];
  let bestV = null;
  let bestH = null;

  for (const target of targets) {
    const tV = [target.x, target.x + target.w / 2, target.x + target.w];
    const tH = [target.y, target.y + target.h / 2, target.y + target.h];
    for (const a of selfV) {
      for (const b of tV) {
        const d = b - a;
        if (Math.abs(d) <= threshold && (!bestV || Math.abs(d) < Math.abs(bestV.d))) {
          bestV = { d, pos: b, target };
        }
      }
    }
    for (const a of selfH) {
      for (const b of tH) {
        const d = b - a;
        if (Math.abs(d) <= threshold && (!bestH || Math.abs(d) < Math.abs(bestH.d))) {
          bestH = { d, pos: b, target };
        }
      }
    }
  }

  const guides = [];
  if (bestV) {
    guides.push({
      axis: 'x',
      pos: bestV.pos,
      from: Math.min(box.y, bestV.target.y),
      to: Math.max(box.y + box.h, bestV.target.y + bestV.target.h),
    });
  }
  if (bestH) {
    guides.push({
      axis: 'y',
      pos: bestH.pos,
      from: Math.min(box.x, bestH.target.x),
      to: Math.max(box.x + box.w, bestH.target.x + bestH.target.w),
    });
  }
  return { dx: bestV ? bestV.d : 0, dy: bestH ? bestH.d : 0, guides };
}

/**
 * Snap a dragged box to the file's guides only: guides are lines, so they pull
 * the box's edges or its centre onto them without touching w or h.
 */
export function snapBoxToGuides(box, guides, threshold = 6) {
  const selfV = [box.x, box.x + box.w / 2, box.x + box.w];
  const selfH = [box.y, box.y + box.h / 2, box.y + box.h];
  let bestV = null;
  let bestH = null;

  for (const guide of guides || []) {
    const candidates = guide.axis === 'x' ? selfV : selfH;
    for (const candidate of candidates) {
      const d = guide.pos - candidate;
      if (Math.abs(d) > threshold) continue;
      const current = guide.axis === 'x' ? bestV : bestH;
      if (current && Math.abs(current.d) <= Math.abs(d)) continue;
      if (guide.axis === 'x') bestV = { d, pos: guide.pos };
      else bestH = { d, pos: guide.pos };
    }
  }

  const lines = [];
  if (bestV) lines.push({ axis: 'x', pos: bestV.pos, from: box.y, to: box.y + box.h });
  if (bestH) lines.push({ axis: 'y', pos: bestH.pos, from: box.x, to: box.x + box.w });
  return { dx: bestV ? bestV.d : 0, dy: bestH ? bestH.d : 0, guides: lines };
}

/* ------------------------------------------------------- align and distribute */

export const ALIGN_MODES = ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'];

export function alignLayers(layers, mode) {
  if (!layers.length) return;
  const bounds = boundsOfLayers(layers);
  for (const layer of layers) {
    const box = layerAABB(layer);
    let dx = 0;
    let dy = 0;
    if (mode === 'left') dx = bounds.x - box.x;
    else if (mode === 'right') dx = bounds.x + bounds.w - (box.x + box.w);
    else if (mode === 'hcenter') dx = bounds.x + bounds.w / 2 - (box.x + box.w / 2);
    else if (mode === 'top') dy = bounds.y - box.y;
    else if (mode === 'bottom') dy = bounds.y + bounds.h - (box.y + box.h);
    else if (mode === 'vcenter') dy = bounds.y + bounds.h / 2 - (box.y + box.h / 2);
    if (dx || dy) shiftTree(layer, dx, dy);
  }
}

export function distributeLayers(layers, axis) {
  if (layers.length < 3) return;
  const entries = layers
    .map((layer) => ({ layer, box: layerAABB(layer) }))
    .sort((a, b) => (axis === 'x' ? a.box.x - b.box.x : a.box.y - b.box.y));
  const first = entries[0].box;
  const last = entries[entries.length - 1].box;
  const span = axis === 'x' ? last.x + last.w - first.x : last.y + last.h - first.y;
  const totalSize = entries.reduce((sum, e) => sum + (axis === 'x' ? e.box.w : e.box.h), 0);
  const gap = (span - totalSize) / (entries.length - 1);
  let cursor = axis === 'x' ? first.x : first.y;
  for (const entry of entries) {
    const current = axis === 'x' ? entry.box.x : entry.box.y;
    const delta = cursor - current;
    if (delta) shiftTree(entry.layer, axis === 'x' ? delta : 0, axis === 'x' ? 0 : delta);
    cursor += (axis === 'x' ? entry.box.w : entry.box.h) + gap;
  }
}

/* ---------------------------------------------------------------- arrange grid */

export function guessGap(layers) {
  const boxes = layers.map(layerAABB).sort((a, b) => a.x - b.x);
  const counts = new Map();
  for (let i = 0; i < boxes.length - 1; i += 1) {
    const gap = Math.round(boxes[i + 1].x - (boxes[i].x + boxes[i].w));
    if (gap > 0) counts.set(gap, (counts.get(gap) || 0) + 1);
  }
  let best = 24;
  let bestCount = 0;
  for (const [gap, count] of counts) {
    if (count > bestCount) {
      best = gap;
      bestCount = count;
    }
  }
  return best;
}

export function tidyLayers(layers, columns) {
  if (layers.length < 2) return;
  const bounds = boundsOfLayers(layers);
  const gap = guessGap(layers);
  const cellW = Math.max(...layers.map((l) => layerAABB(l).w));
  const cellH = Math.max(...layers.map((l) => layerAABB(l).h));
  const cols = Math.max(1, columns || Math.ceil(Math.sqrt(layers.length)));
  layers.forEach((layer, index) => {
    const row = Math.floor(index / cols);
    const col = index % cols;
    const targetX = bounds.x + col * (cellW + gap);
    const targetY = bounds.y + row * (cellH + gap);
    moveTreeTo(layer, targetX, targetY);
  });
}

/* ------------------------------------------------------------------- fine gridding */

export function roundTree(layer, step = 1) {
  if (layer.type === 'connector') return;
  layer.x = Math.round(layer.x / step) * step;
  layer.y = Math.round(layer.y / step) * step;
  layer.w = Math.max(1, Math.round(layer.w / step) * step);
  layer.h = Math.max(1, Math.round(layer.h / step) * step);
  if (layer.children) for (const child of layer.children) roundTree(child, step);
}

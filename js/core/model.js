/**
 * The document model: files, pages and layers, plus the helpers that walk and
 * reshape the layer tree. Everything here is plain JSON so a file can be
 * snapshotted, cloned and stored without translation.
 */
import { uid, deepClone } from './utils.js';

export const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

export const FONT_FAMILIES = [
  { label: 'System', value: FONT_STACK },
  { label: 'Helvetica', value: 'Helvetica Neue, Helvetica, Arial, sans-serif' },
  { label: 'Georgia', value: 'Georgia, Times New Roman, serif' },
  { label: 'Times', value: 'Times New Roman, Times, serif' },
  { label: 'Courier', value: 'Courier New, Courier, monospace' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Trebuchet', value: 'Trebuchet MS, Lucida Grande, sans-serif' },
];

export const FONT_WEIGHTS = [
  { label: 'Light', value: 300 },
  { label: 'Regular', value: 400 },
  { label: 'Medium', value: 500 },
  { label: 'Semibold', value: 600 },
  { label: 'Bold', value: 700 },
];

export const STICKY_COLORS = ['#ffd66b', '#a7f3d0', '#ffb4a2', '#d9caff'];

export const FRAME_PRESETS = [
  { name: 'iPhone 16', w: 393, h: 852 },
  { name: 'iPhone 16 Pro Max', w: 440, h: 956 },
  { name: 'iPad 11-inch', w: 834, h: 1194 },
  { name: 'Desktop 1440', w: 1440, h: 900 },
  { name: 'Square post', w: 1080, h: 1080 },
];

const NAME_BY_TYPE = {
  frame: 'Frame',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  arrow: 'Arrow',
  star: 'Star',
  polygon: 'Polygon',
  text: 'Text',
  group: 'Group',
  sticky: 'Sticky note',
  stroke: 'Drawing',
  connector: 'Connector',
  instance: 'Instance',
};

export const TYPE_GLYPH = {
  frame: '▣',
  rect: '▭',
  ellipse: '◯',
  line: '╱',
  arrow: '➔',
  star: '★',
  polygon: '⬠',
  text: 'T',
  group: '❏',
  sticky: '▤',
  stroke: '✎',
  connector: '↝',
  instance: '◆',
};

/* ------------------------------------------------------------------ defaults */

export function defaultFill(overrides) {
  return Object.assign(
    {
      type: 'solid', // solid | gradient | image | none
      color: '#d9d9d9',
      stops: [
        { color: '#7b61ff', opacity: 1 },
        { color: '#22d3ee', opacity: 1 },
      ],
      angle: 135,
      imageId: null,
      imageMode: 'fill', // fill | stretch
      imageScale: 1,
      imageX: 0,
      imageY: 0,
    },
    overrides || {},
  );
}

export function defaultStroke(overrides) {
  return Object.assign(
    {
      enabled: false,
      color: '#15151c',
      width: 1,
      style: 'solid', // solid | dashed
      cap: 'round', // round | square
      dash: 4,
    },
    overrides || {},
  );
}

export function defaultShadow(overrides) {
  return Object.assign({ enabled: false, x: 0, y: 4, blur: 12, color: '#00000066' }, overrides || {});
}

export function defaultText(overrides) {
  return Object.assign(
    {
      content: 'Text',
      fontFamily: FONT_STACK,
      fontSize: 16,
      fontWeight: 500,
      lineHeight: 1.4,
      letterSpacing: 0,
      align: 'left', // left | center | right
      sizing: 'fixed', // fixed | auto-width | auto-height
    },
    overrides || {},
  );
}

export function defaultAutoLayout(overrides) {
  return Object.assign(
    { enabled: false, direction: 'row', gap: 12, padding: 16, align: 'start' },
    overrides || {},
  );
}

const TYPE_DEFAULTS = {
  frame: () => ({ w: 390, h: 844, fill: { type: 'solid', color: '#ffffff' } }),
  rect: () => ({ w: 160, h: 120, fill: { type: 'solid', color: '#d9d9d9' } }),
  ellipse: () => ({ w: 140, h: 140, fill: { type: 'solid', color: '#d9d9d9' } }),
  star: () => ({ w: 140, h: 140, fill: { type: 'solid', color: '#d9d9d9' } }),
  polygon: () => ({ w: 140, h: 140, fill: { type: 'solid', color: '#d9d9d9' } }),
  line: () => ({
    w: 160,
    h: 1,
    fill: { type: 'none' },
    stroke: { enabled: true, width: 2, color: '#15151c' },
  }),
  arrow: () => ({
    w: 160,
    h: 1,
    fill: { type: 'none' },
    stroke: { enabled: true, width: 2, color: '#15151c' },
  }),
  text: () => ({
    w: 220,
    h: 24,
    fill: { type: 'solid', color: '#15151c' },
    text: { content: 'Text' },
  }),
  group: () => ({ fill: { type: 'none' } }),
  sticky: () => ({
    w: 180,
    h: 180,
    radius: 10,
    fill: { type: 'solid', color: STICKY_COLORS[0] },
    text: { content: '', fontSize: 15, fontWeight: 500, lineHeight: 1.35 },
  }),
  stroke: () => ({
    w: 1,
    h: 1,
    fill: { type: 'none' },
    stroke: { enabled: true, width: 3, color: '#15151c' },
    strokePoints: [],
  }),
  connector: () => ({
    w: 1,
    h: 1,
    fill: { type: 'none' },
    stroke: { enabled: true, width: 2, color: '#ff7a59' },
    fromId: null,
    toId: null,
  }),
  instance: () => ({ w: 160, h: 120, fill: { type: 'none' } }),
};

export function makeLayer(type = 'rect', patch = {}) {
  const base = {
    id: uid(type),
    type,
    name: NAME_BY_TYPE[type] || 'Layer',
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    rotation: 0,
    flipX: false,
    flipY: false,
    opacity: 1,
    visible: true,
    locked: false,
    fill: defaultFill(),
    stroke: defaultStroke(),
    shadow: defaultShadow(),
    blur: 0,
    radius: 0,
    points: 5,
    innerRadius: 0.5,
    sides: 6,
    line: { x1: 0, y1: 0, x2: 1, y2: 1 },
    text: defaultText(),
    children: [],
    autoLayout: defaultAutoLayout(),
    isComponent: false,
    componentId: null,
    clipContent: true,
    fromId: null,
    toId: null,
    strokePoints: null,
  };

  const typed = TYPE_DEFAULTS[type] ? TYPE_DEFAULTS[type]() : {};
  const layer = { ...base, ...typed };

  layer.fill = defaultFill(typed.fill);
  layer.stroke = defaultStroke(typed.stroke);
  layer.text = defaultText(typed.text);

  for (const [key, value] of Object.entries(patch)) {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      layer[key] &&
      typeof layer[key] === 'object' &&
      !Array.isArray(layer[key])
    ) {
      layer[key] = { ...layer[key], ...value };
    } else {
      layer[key] = value;
    }
  }
  return layer;
}

export function makePage(name = 'Page 1') {
  return { id: uid('page'), name, layers: [] };
}

export function makeFile({
  name = 'Untitled design',
  type = 'design',
  width = 390,
  height = 844,
  background = '#ffffff',
} = {}) {
  const page = makePage('Page 1');
  return {
    id: uid('file'),
    name,
    type, // design | board
    createdAt: Date.now(),
    updatedAt: Date.now(),
    starred: false,
    trashed: false,
    trashedAt: null,
    canvas: { width, height, background },
    pages: [page],
    images: {},
    styles: [],
    guides: [],
    links: [],
    comments: [],
    versions: [],
    exportSettings: { scale: 2, format: 'png' },
  };
}

export function makeComment(x, y, text, author = 'You') {
  return {
    id: uid('comment'),
    x,
    y,
    resolved: false,
    messages: [{ id: uid('msg'), author, text, ts: Date.now() }],
  };
}

/* --------------------------------------------------------------- tree helpers */

export function walk(layers, fn, parent = null) {
  for (const layer of layers || []) {
    fn(layer, parent);
    if (layer.children && layer.children.length) walk(layer.children, fn, layer);
  }
}

export function flatten(layers, out = []) {
  for (const layer of layers || []) {
    out.push(layer);
    if (layer.children && layer.children.length) flatten(layer.children, out);
  }
  return out;
}

export function findLayer(page, id) {
  let found = null;
  walk(page.layers, (layer) => {
    if (layer.id === id) found = layer;
  });
  return found;
}

export function findParent(page, id) {
  let result = null;
  const scan = (list, parent) => {
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].id === id) {
        result = { list, index: i, parent };
        return true;
      }
      const kids = list[i].children;
      if (kids && kids.length && scan(kids, list[i])) return true;
    }
    return false;
  };
  scan(page.layers, null);
  return result;
}

/** Path from a page's root down to the layer: [outermost, …, layer]. */
export function layerPath(page, id) {
  const path = [];
  const walkPath = (list, chain) => {
    for (const layer of list) {
      const next = [...chain, layer];
      if (layer.id === id) {
        path.push(...next);
        return true;
      }
      if (layer.children && layer.children.length && walkPath(layer.children, next)) return true;
    }
    return false;
  };
  walkPath(page.layers, []);
  return path;
}

export function removeLayerById(page, id) {
  const found = findParent(page, id);
  if (!found) return null;
  return found.list.splice(found.index, 1)[0];
}

export function collectIds(layer, out = []) {
  out.push(layer.id);
  if (layer.children) for (const child of layer.children) collectIds(child, out);
  return out;
}

export function isContainer(layer) {
  return !!layer && (layer.type === 'frame' || layer.type === 'group');
}

export function isTexty(layer) {
  return !!layer && (layer.type === 'text' || layer.type === 'sticky');
}

export function uniqueName(page, base) {
  const taken = new Set();
  walk(page.layers, (l) => taken.add(l.name));
  if (!taken.has(base)) return base;
  let i = 2;
  while (taken.has(`${base} ${i}`)) i += 1;
  return `${base} ${i}`;
}

export function shiftTree(layer, dx, dy) {
  if (layer.type === 'connector') return layer;
  layer.x += dx;
  layer.y += dy;
  if (layer.strokePoints) layer.strokePoints = layer.strokePoints.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  if (layer.children) for (const child of layer.children) shiftTree(child, dx, dy);
  return layer;
}

export function reidTree(layer) {
  layer.id = uid(layer.type || 'layer');
  if (layer.children) for (const child of layer.children) reidTree(child);
  return layer;
}

export function duplicateLayerDeep(layer, dx = 0, dy = 0) {
  const copy = deepClone(layer);
  reidTree(copy);
  if (copy.isComponent) copy.isComponent = false;
  shiftTree(copy, dx, dy);
  return copy;
}

/** Union of a layer's own children, used to keep a group's box honest. */
export function childrenBounds(layer) {
  const kids = layer.children || [];
  if (!kids.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const kid of kids) {
    const rad = (kid.rotation || 0) * (Math.PI / 180);
    const cx = kid.x + kid.w / 2;
    const cy = kid.y + kid.h / 2;
    const corners = [
      { x: kid.x, y: kid.y },
      { x: kid.x + kid.w, y: kid.y },
      { x: kid.x + kid.w, y: kid.y + kid.h },
      { x: kid.x, y: kid.y + kid.h },
    ];
    for (const pt of corners) {
      const dx = pt.x - cx;
      const dy = pt.y - cy;
      const px = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
      const py = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
  }
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

export function fitGroupBounds(group) {
  if (group.type !== 'group') return group;
  const box = childrenBounds(group);
  if (box) {
    group.x = box.x;
    group.y = box.y;
    group.w = box.w;
    group.h = box.h;
  }
  return group;
}

/** Lay a frame's children out in a row or column. Grows the frame when needed. */
export function reflowAutoLayout(frame) {
  const cfg = frame.autoLayout;
  if (!cfg || !cfg.enabled || !frame.children || !frame.children.length) return;
  const pad = cfg.padding;
  const gap = cfg.gap;
  const row = cfg.direction === 'row';
  let cursorX = frame.x + pad;
  let cursorY = frame.y + pad;
  let runWidth = 0;
  let runHeight = 0;
  let maxCross = 0;

  for (const child of frame.children) {
    if (row) {
      child.x = cursorX;
      cursorX += child.w + gap;
      runWidth += child.w + gap;
      maxCross = Math.max(maxCross, child.h);
    } else {
      child.y = cursorY;
      cursorY += child.h + gap;
      runHeight += child.h + gap;
      maxCross = Math.max(maxCross, child.w);
    }
  }

  for (const child of frame.children) {
    if (row) {
      if (cfg.align === 'center') child.y = frame.y + (frame.h - child.h) / 2;
      else if (cfg.align === 'end') child.y = frame.y + frame.h - pad - child.h;
      else child.y = frame.y + pad;
    } else if (cfg.align === 'center') child.x = frame.x + (frame.w - child.w) / 2;
    else if (cfg.align === 'end') child.x = frame.x + frame.w - pad - child.w;
    else child.x = frame.x + pad;
  }

  const neededW = runWidth - gap + pad * 2;
  const neededH = runHeight - gap + pad * 2;
  if (row) {
    frame.w = Math.max(frame.w, neededW);
    frame.h = Math.max(frame.h, maxCross + pad * 2);
  } else {
    frame.h = Math.max(frame.h, neededH);
    frame.w = Math.max(frame.w, maxCross + pad * 2);
  }
}

/** The frame that directly owns a layer, if any. */
export function owningFrame(page, layerId) {
  let result = null;
  walk(page.layers, (layer) => {
    if (result || layer.type !== 'frame') return;
    if ((layer.children || []).some((child) => child.id === layerId)) result = layer;
  });
  return result;
}

export function textOfLayer(layer) {
  if (layer.type === 'text' || layer.type === 'sticky') return layer.text.content || '';
  return '';
}

export function fileTextContent(file) {
  const parts = [];
  for (const page of file.pages || []) {
    walk(page.layers, (layer) => {
      if (layer.type === 'text' || layer.type === 'sticky') parts.push(layer.text.content || '');
      parts.push(layer.name || '');
    });
  }
  return parts.join(' ').toLowerCase();
}

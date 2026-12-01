/**
 * Canvas viewport and interaction: pan, zoom, select, marquee, drag, resize,
 * rotate, snapping, and the drawing tools (shapes, pen, sticky, connector,
 * text, photo, comment, eyedropper).
 */
import * as store from '../state/store.js';
import * as Model from '../core/model.js';
import * as Geo from '../core/geometry.js';
import { drawScene, screenToPage, pageToScreen, setImageLoadHandler } from '../core/render.js';
import { el, toast } from './dom.js';
import { clamp, deepClone } from '../core/utils.js';
import { pickImage } from './media.js';

const SHAPE_TOOLS = ['frame', 'rect', 'ellipse', 'line', 'arrow', 'star', 'polygon'];
const RULER = 18;

export function createCanvasController(options) {
  const { host, onViewChange, onCreateComment, onConnectorHint } = options;
  const file0 = store.activeFile();
  const isBoard = !!(file0 && file0.type === 'board');

  const canvas = el('canvas', { class: 'design-canvas' });
  host.append(canvas);
  const ctx = canvas.getContext('2d');
  const view = store.state.view;

  let cssWidth = 1;
  let cssHeight = 1;
  let dpr = Math.min(2, window.devicePixelRatio || 1);
  let drag = null;
  let marquee = null;
  let snapGuides = null;
  let lastSnapKey = '';
  let hoverId = null;
  let linkLines = null;
  let spaceDown = false;
  let connectorFrom = null;
  let textEditor = null;
  let loupe = null;
  const pointers = new Map();
  let pinch = null;

  /* ------------------------------------------------------------------ setup */

  function resize() {
    const rect = host.getBoundingClientRect();
    cssWidth = Math.max(1, Math.floor(rect.width));
    cssHeight = Math.max(1, Math.floor(rect.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    redraw();
  }

  setImageLoadHandler(() => redraw());

  function redraw() {
    if (!canvas.isConnected) return;
    const file = store.activeFile();
    const page = store.activePage();
    let selectionLayers = [];
    try {
      selectionLayers = store.selectionLayers();
    } catch (err) {
      selectionLayers = [];
    }
    drawScene(ctx, {
      file,
      page,
      view,
      width: cssWidth,
      height: cssHeight,
      dpr,
      selectionLayers,
      marquee,
      snapGuides,
      hoverId,
      showGrid: !!(file && file.type !== 'board' && store.state.settings.showGrid),
      showRulers: !!store.state.settings.showRulers,
      activeCommentId: store.state.activeCommentId,
      showComments: !!file,
      linkLines,
    });
  }

  function notifyView() {
    if (onViewChange) onViewChange(view);
  }

  /* ------------------------------------------------------------------ zoom */

  function zoomAt(local, factor) {
    const before = screenToPage(view, local.x, local.y);
    const next = clamp(view.zoom * factor, 0.02, 64);
    if (next === view.zoom) return;
    view.zoom = next;
    view.x = local.x - before.x * next;
    view.y = local.y - before.y * next;
    redraw();
    notifyView();
  }

  function zoomBy(factor) {
    zoomAt({ x: cssWidth / 2, y: cssHeight / 2 }, factor);
  }

  function setZoom(zoom) {
    zoomAt({ x: cssWidth / 2, y: cssHeight / 2 }, zoom / view.zoom);
  }

  function fitBox(box, padding = 64) {
    if (!box || !box.w || !box.h) return;
    // Leave room under the artboard for the floating tool pill.
    const gutter = 76;
    const availableWidth = Math.max(80, cssWidth - padding);
    const availableHeight = Math.max(80, cssHeight - padding - gutter);
    const zoom = clamp(Math.min(availableWidth / box.w, availableHeight / box.h), 0.02, 4);
    view.zoom = zoom;
    view.x = cssWidth / 2 - (box.x + box.w / 2) * zoom;
    view.y = padding / 2 + availableHeight / 2 - (box.y + box.h / 2) * zoom;
    redraw();
    notifyView();
  }

  function fitToContent() {
    const page = store.activePage();
    if (!page) return;
    if (page.layers.length) fitBox(Geo.boundsOfLayers(page.layers));
    else {
      const file = store.activeFile();
      fitBox({ x: 0, y: 0, w: file.canvas.width, h: file.canvas.height });
    }
  }

  function zoomToLayer(layerId) {
    const page = store.activePage();
    if (!page) return;
    const layer = Model.findLayer(page, layerId);
    if (!layer) return;
    fitBox(Geo.layerAABB(layer), 160);
  }

  function centerOnPagePoint(x, y) {
    view.x = cssWidth / 2 - x * view.zoom;
    view.y = cssHeight / 2 - y * view.zoom;
    redraw();
    notifyView();
  }

  /* --------------------------------------------------------------- helpers */

  function localPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function selectionHandles() {
    const layers = store.selectionLayers();
    if (!layers.length) return null;
    const box = Geo.boundsOfLayers(layers);
    const pageCorners =
      layers.length === 1
        ? Geo.layerCorners(layers[0])
        : [
            { x: box.x, y: box.y },
            { x: box.x + box.w, y: box.y },
            { x: box.x + box.w, y: box.y + box.h },
            { x: box.x, y: box.y + box.h },
          ];
    const corners = pageCorners.map((point) => pageToScreen(view, point.x, point.y));
    const topMid = { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 };
    const bottomMid = { x: (corners[3].x + corners[2].x) / 2, y: (corners[3].y + corners[2].y) / 2 };
    const length = Math.hypot(topMid.x - bottomMid.x, topMid.y - bottomMid.y) || 1;
    const rotateHandle = {
      x: topMid.x + ((topMid.x - bottomMid.x) / length) * 22,
      y: topMid.y + ((topMid.y - bottomMid.y) / length) * 22,
    };
    return { corners, rotate: rotateHandle, box, pageCorners };
  }

  function handleAt(local) {
    const handles = selectionHandles();
    if (!handles) return null;
    if (distance(local, handles.rotate) < 14) return { type: 'rotate', handles };
    for (let i = 0; i < handles.corners.length; i += 1) {
      if (distance(local, handles.corners[i]) < 12) return { type: 'resize', index: i, handles };
    }
    return null;
  }

  function guideAt(local) {
    const file = store.activeFile();
    if (!file || !file.guides) return null;
    for (const guide of file.guides) {
      const screen = guide.axis === 'x' ? pageToScreen(view, guide.pos, 0).x : pageToScreen(view, 0, guide.pos).y;
      const current = guide.axis === 'x' ? local.x : local.y;
      if (Math.abs(screen - current) < 6) return guide;
    }
    return null;
  }

  function commentAt(local) {
    const file = store.activeFile();
    if (!file || !file.comments) return null;
    for (const comment of file.comments) {
      if (comment.resolved && comment.id !== store.state.activeCommentId) continue;
      const point = pageToScreen(view, comment.x, comment.y);
      if (distance(local, point) < 15) return comment;
    }
    return null;
  }

  function snapTargets(excludedIds) {
    const page = store.activePage();
    const file = store.activeFile();
    const targets = [];
    if (!page || !file) return targets;
    if (file.type !== 'board') {
      targets.push({ x: 0, y: 0, w: file.canvas.width, h: file.canvas.height });
    }
    for (const layer of page.layers) {
      if (excludedIds.has(layer.id)) continue;
      if (!layer.visible) continue;
      targets.push(Geo.layerAABB(layer));
    }
    return targets;
  }

  function excludedSetFrom(layers) {
    const set = new Set();
    for (const layer of layers) {
      set.add(layer.id);
      if (layer.children) for (const child of layer.children) set.add(child.id);
    }
    return set;
  }

  /** Ticks the device once for each new snap line, where the browser offers it. */
  function tickSnap(guides) {
    const key = guides.map((guide) => `${guide.axis}${Math.round(guide.pos)}`).join('|');
    if (key === lastSnapKey) return;
    lastSnapKey = key;
    if (!key || !navigator.vibrate) return;
    navigator.vibrate(6);
  }

  /* --------------------------------------------------------------- gestures */

  function beginMove(startPage) {
    const layers = store.selectionLayers();
    if (!layers.length) return;
    store.beginGesture('Move');
    drag = {
      mode: 'move',
      start: startPage,
      layers,
      applied: { x: 0, y: 0 },
      startBox: Geo.boundsOfLayers(layers),
      targets: store.state.settings.snapLayers ? snapTargets(excludedSetFrom(layers)) : [],
    };
  }

  function beginResize(index, startPage) {
    const layers = store.selectionLayers();
    if (!layers.length) return;
    store.beginGesture('Resize');
    const box = Geo.boundsOfLayers(layers);
    const corners = [
      { x: box.x, y: box.y },
      { x: box.x + box.w, y: box.y },
      { x: box.x + box.w, y: box.y + box.h },
      { x: box.x, y: box.y + box.h },
    ];
    drag = {
      mode: 'resize',
      index,
      fixed: corners[(index + 2) % 4],
      layers,
      startBox: box,
      originals: layers.map((layer) => ({ id: layer.id, data: deepClone(layer) })),
    };
  }

  function beginRotate(startPage) {
    const layers = store.selectionLayers();
    if (!layers.length) return;
    store.beginGesture('Rotate');
    const box = Geo.boundsOfLayers(layers);
    const center = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    drag = {
      mode: 'rotate',
      center,
      startAngle: Math.atan2(startPage.y - center.y, startPage.x - center.x),
      applied: 0,
      layers,
    };
  }

  function restoreOriginals() {
    const page = store.activePage();
    for (const entry of drag.originals) {
      const layer = Model.findLayer(page, entry.id);
      if (layer) Object.assign(layer, deepClone(entry.data));
    }
  }

  /* ---------------------------------------------------------------- pointer */

  function onPointerDown(event) {
    if (event.button === 2) return;
    const local = localPoint(event);
    pointers.set(event.pointerId, local);
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (err) {
      /* ignore */
    }

    if (pointers.size === 2) {
      if (drag && drag.mode !== 'pan') {
        if (drag.originals) restoreOriginals();
        store.cancelGesture();
        drag = null;
      }
      const pts = [...pointers.values()];
      pinch = {
        distance: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1,
        midpoint: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
        zoom: view.zoom,
        view: { x: view.x, y: view.y, zoom: view.zoom },
      };
      return;
    }
    if (pointers.size > 2) return;

    const file = store.activeFile();
    const page = store.activePage();
    if (!file || !page) return;
    const point = screenToPage(view, local.x, local.y);

    if (textEditor) finishTextEdit();

    // Panning with space or the middle button.
    if (spaceDown || event.button === 1) {
      drag = { mode: 'pan', last: local };
      canvas.style.cursor = 'grabbing';
      return;
    }

    // Rulers drop guides.
    if (store.state.settings.showRulers && (local.y <= RULER || local.x <= RULER)) {
      const axis = local.y <= RULER ? 'y' : 'x';
      const pos = axis === 'y' ? point.y : point.x;
      store.addGuide(axis, pos);
      const guide = (store.activeFile().guides || []).slice(-1)[0];
      if (guide) drag = { mode: 'guide', id: guide.id, axis };
      return;
    }

    const guide = guideAt(local);
    if (guide) {
      store.beginGesture('Move guide');
      drag = { mode: 'guide', id: guide.id, axis: guide.axis, moved: false };
      return;
    }

    const comment = commentAt(local);
    if (comment) {
      store.setActiveComment(comment.id);
      if (onCreateComment) onCreateComment({ existing: comment });
      return;
    }

    const handle = handleAt(local);
    if (handle && handle.type === 'resize') {
      beginResize(handle.index, point);
      return;
    }
    if (handle && handle.type === 'rotate') {
      beginRotate(point);
      return;
    }

    const tool = store.state.tool;
    if (tool === 'comment') {
      if (onCreateComment) onCreateComment({ point });
      return;
    }
    if (tool === 'eyedropper') {
      drag = { mode: 'eyedropper' };
      return;
    }
    if (tool === 'photo') {
      placePhoto(point);
      return;
    }
    if (tool === 'sticky') {
      createSticky(point);
      return;
    }
    if (tool === 'pen') {
      beginPen(point);
      return;
    }
    if (tool === 'connector') {
      handleConnectorClick(point);
      return;
    }
    if (tool === 'text') {
      createTextAt(point);
      return;
    }
    if (SHAPE_TOOLS.includes(tool)) {
      drag = { mode: 'create', tool, start: point };
      marquee = { x: point.x, y: point.y, w: 0, h: 0 };
      return;
    }

    // Move tool.
    const hits = Geo.pickAt(page, point.x, point.y);
    if (hits.length) {
      const target = Geo.selectableAncestor(page, hits[0].id) || hits[0];
      const additive = event.shiftKey;
      if (additive) store.select([target.id], { toggle: true });
      else if (!store.state.selection.includes(target.id)) store.select([target.id]);
      if (store.state.selection.length) beginMove(point);
    } else {
      if (!event.shiftKey) store.clearSelection();
      drag = { mode: 'marquee', start: point, additive: event.shiftKey };
      marquee = { x: point.x, y: point.y, w: 0, h: 0 };
    }
  }

  function onPointerMove(event) {
    const local = localPoint(event);
    if (pointers.has(event.pointerId)) pointers.set(event.pointerId, local);

    if (pinch && pointers.size === 2) {
      const pts = [...pointers.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const anchor = screenToPage(pinch.view, pinch.midpoint.x, pinch.midpoint.y);
      const nextZoom = clamp((pinch.zoom * dist) / pinch.distance, 0.02, 64);
      view.zoom = nextZoom;
      view.x = mid.x - anchor.x * nextZoom;
      view.y = mid.y - anchor.y * nextZoom;
      redraw();
      notifyView();
      return;
    }

    const file = store.activeFile();
    const page = store.activePage();
    if (!file || !page) return;
    const point = screenToPage(view, local.x, local.y);

    if (!drag) {
      // Hover highlight for the move tool.
      if (store.state.tool === 'move') {
        const hits = Geo.pickAt(page, point.x, point.y);
        const next = hits.length ? (Geo.selectableAncestor(page, hits[0].id) || hits[0]).id : null;
        if (next !== hoverId) {
          hoverId = next;
          redraw();
        }
      }
      return;
    }

    switch (drag.mode) {
      case 'pan': {
        view.x += local.x - drag.last.x;
        view.y += local.y - drag.last.y;
        drag.last = local;
        redraw();
        notifyView();
        break;
      }
      case 'move': {
        let dx = point.x - drag.start.x;
        let dy = point.y - drag.start.y;
        snapGuides = null;
        const prefs = store.state.settings;
        let snappedX = false;
        let snappedY = false;

        if (!event.altKey) {
          const moving = {
            x: drag.startBox.x + dx,
            y: drag.startBox.y + dy,
            w: drag.startBox.w,
            h: drag.startBox.h,
          };
          const threshold = 6 / view.zoom;
          const candidatesX = [];
          const candidatesY = [];

          if (prefs.snapLayers && drag.targets.length) {
            const boxSnap = Geo.snapBox(moving, drag.targets, threshold);
            if (boxSnap.dx) candidatesX.push({ d: boxSnap.dx, guide: boxSnap.guides.find((g) => g.axis === 'x') });
            if (boxSnap.dy) candidatesY.push({ d: boxSnap.dy, guide: boxSnap.guides.find((g) => g.axis === 'y') });
          }
          if (prefs.snapGuides) {
            const guideSnap = Geo.snapBoxToGuides(moving, store.activeFile().guides || [], threshold);
            if (guideSnap.dx) candidatesX.push({ d: guideSnap.dx, guide: guideSnap.guides.find((g) => g.axis === 'x') });
            if (guideSnap.dy) candidatesY.push({ d: guideSnap.dy, guide: guideSnap.guides.find((g) => g.axis === 'y') });
          }

          const closest = (list) =>
            list.reduce((best, entry) => (!best || Math.abs(entry.d) < Math.abs(best.d) ? entry : best), null);
          const chosenX = closest(candidatesX);
          const chosenY = closest(candidatesY);
          const lines = [];

          if (chosenX) {
            dx += chosenX.d;
            snappedX = true;
            if (chosenX.guide) lines.push(chosenX.guide);
          }
          if (chosenY) {
            dy += chosenY.d;
            snappedY = true;
            if (chosenY.guide) lines.push(chosenY.guide);
          }
          snapGuides = lines.length ? lines : null;
        }

        if (prefs.snapPixel) {
          if (!snappedX) {
            const nextX = drag.startBox.x + dx;
            dx += Math.round(nextX) - nextX;
          }
          if (!snappedY) {
            const nextY = drag.startBox.y + dy;
            dy += Math.round(nextY) - nextY;
          }
        }

        const deltaX = dx - drag.applied.x;
        const deltaY = dy - drag.applied.y;
        if (deltaX || deltaY) {
          for (const layer of drag.layers) Model.shiftTree(layer, deltaX, deltaY);
          drag.applied = { x: dx, y: dy };
        }
        tickSnap(snapGuides || []);
        store.touch();
        redraw();
        break;
      }
      case 'resize': {
        restoreOriginals();
        let box = Geo.normalizeBox(drag.fixed, point);
        box = { x: box.x, y: box.y, w: Math.max(1, box.w), h: Math.max(1, box.h) };
        if (event.shiftKey) {
          const ratio = drag.startBox.w / (drag.startBox.h || 1);
          box.h = Math.max(1, box.w / ratio);
        }
        if (store.state.settings.snapPixel) {
          const left = Math.round(box.x);
          const top = Math.round(box.y);
          box = {
            x: left,
            y: top,
            w: Math.max(1, Math.round(box.x + box.w) - left),
            h: Math.max(1, Math.round(box.y + box.h) - top),
          };
        }
        for (const layer of drag.layers) {
          if (drag.layers.length === 1) {
            Geo.setLayerBox(layer, box);
          } else {
            const original = drag.originals.find((entry) => entry.id === layer.id);
            if (!original) continue;
            const sx = box.w / (drag.startBox.w || 1);
            const sy = box.h / (drag.startBox.h || 1);
            Geo.setLayerBox(layer, {
              x: box.x + (original.data.x - drag.startBox.x) * sx,
              y: box.y + (original.data.y - drag.startBox.y) * sy,
              w: Math.max(1, original.data.w * sx),
              h: Math.max(1, original.data.h * sy),
            });
          }
        }
        store.touch();
        redraw();
        break;
      }
      case 'rotate': {
        let angle = Math.atan2(point.y - drag.center.y, point.x - drag.center.x);
        let delta = ((angle - drag.startAngle) * 180) / Math.PI;
        if (event.shiftKey) delta = Math.round(delta / 15) * 15;
        const step = delta - drag.applied;
        if (step) {
          for (const layer of drag.layers) Geo.rotateTree(layer, drag.center.x, drag.center.y, step);
          drag.applied = delta;
        }
        store.touch();
        redraw();
        break;
      }
      case 'marquee': {
        marquee = Geo.normalizeBox(drag.start, point);
        redraw();
        break;
      }
      case 'create': {
        marquee = Geo.normalizeBox(drag.start, point);
        redraw();
        break;
      }
      case 'guide': {
        const guide = (store.activeFile().guides || []).find((g) => g.id === drag.id);
        if (guide) {
          drag.moved = true;
          store.moveGuide(drag.id, drag.axis === 'x' ? point.x : point.y);
          redraw();
        }
        break;
      }
      case 'pen': {
        const pts = drag.layer.strokePoints;
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(point.x - last.x, point.y - last.y) > 1.5) {
          pts.push({ x: point.x, y: point.y });
          updateStrokeBounds(drag.layer);
          store.touch();
          redraw();
        }
        break;
      }
      case 'eyedropper': {
        sampleColor(local);
        break;
      }
      default:
        break;
    }
  }

  function onPointerUp(event) {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!drag) return;
    const local = localPoint(event);
    const page = store.activePage();
    const point = screenToPage(view, local.x, local.y);

    switch (drag.mode) {
      case 'pan':
        canvas.style.cursor = defaultCursor();
        break;
      case 'move':
      case 'resize':
      case 'rotate':
        store.endGesture();
        break;
      case 'marquee': {
        if (page && marquee && (marquee.w > 1 || marquee.h > 1)) {
          const ids = Geo.marqueeHit(page, marquee);
          store.select(ids, { additive: drag.additive });
        }
        marquee = null;
        store.cancelGesture();
        break;
      }
      case 'create': {
        finishCreate(drag.tool, drag.start, point);
        marquee = null;
        break;
      }
      case 'guide': {
        const guide = (store.activeFile().guides || []).find((g) => g.id === drag.id);
        const inRuler = drag.axis === 'x' ? local.x <= RULER : local.y <= RULER;
        if (guide && inRuler) store.removeGuide(guide.id);
        else if (drag.moved) store.endGesture();
        else store.cancelGesture();
        break;
      }
      case 'pen': {
        if (drag.layer.strokePoints.length < 3) {
          const index = page.layers.indexOf(drag.layer);
          if (index >= 0) page.layers.splice(index, 1);
          store.cancelGesture();
        } else {
          store.endGesture();
        }
        break;
      }
      case 'eyedropper': {
        applySampledColor();
        break;
      }
      default:
        break;
    }
    snapGuides = null;
    drag = null;
    redraw();
  }

  function onPointerCancel(event) {
    pointers.delete(event.pointerId);
    if (drag && drag.originals) restoreOriginals();
    if (drag && (drag.mode === 'move' || drag.mode === 'resize' || drag.mode === 'rotate')) store.cancelGesture();
    drag = null;
    marquee = null;
    snapGuides = null;
    redraw();
  }

  /* ------------------------------------------------------------------ tools */

  function defaultCursor() {
    const tool = store.state.tool;
    if (tool === 'move') return 'default';
    if (tool === 'text') return 'text';
    if (tool === 'eyedropper') return 'crosshair';
    return 'crosshair';
  }

  function finishCreate(tool, start, end) {
    const page = store.activePage();
    if (!page) return;
    let box = Geo.normalizeBox(start, end);
    if (box.w < 4 || box.h < 4) {
      const size = tool === 'frame' ? { w: 0, h: 0 } : { w: 120, h: 100 };
      box = { x: end.x - (size.w || 60) / 2, y: end.y - (size.h || 50) / 2, w: size.w, h: size.h };
      if (tool === 'frame') {
        const file = store.activeFile();
        box = { x: Math.round(end.x), y: Math.round(end.y), w: file.canvas.width, h: file.canvas.height };
      }
    }

    const layer = Model.makeLayer(tool, {
      x: Math.round(box.x),
      y: Math.round(box.y),
      w: Math.round(box.w),
      h: Math.round(box.h),
    });

    if (tool === 'line' || tool === 'arrow') {
      const right = end.x >= start.x;
      const down = end.y >= start.y;
      layer.line = {
        x1: right ? 0 : 1,
        y1: down ? 0 : 1,
        x2: right ? 1 : 0,
        y2: down ? 1 : 0,
      };
      layer.h = Math.max(1, Math.round(box.h));
    }
    if (tool === 'frame') {
      const parent = page.layers.length ? page.layers[0] : null;
      if (parent && parent.type === 'frame' && !parent.children.length) {
        // First frame already exists and is empty — replace it rather than stacking.
        store.commit('Add frame', () => {
          parent.x = layer.x;
          parent.y = layer.y;
          parent.w = layer.w;
          parent.h = layer.h;
        });
        store.select([parent.id]);
        store.setTool('move');
        return;
      }
    }
    store.addLayer(layer);
    store.setTool('move');
  }

  function createTextAt(point) {
    const layer = Model.makeLayer('text', {
      x: Math.round(point.x),
      y: Math.round(point.y),
      text: { content: 'Text', sizing: 'auto-width' },
    });
    store.addLayer(layer);
    store.setTool('move');
    startTextEdit(layer, { selectAll: true });
  }

  function createSticky(point) {
    const layer = Model.makeLayer('sticky', {
      x: Math.round(point.x - 90),
      y: Math.round(point.y - 90),
    });
    store.addLayer(layer);
    store.setTool('move');
    startTextEdit(layer, { selectAll: true });
  }

  function beginPen(point) {
    const page = store.activePage();
    if (!page) return;
    const layer = Model.makeLayer('stroke', {
      name: Model.uniqueName(page, 'Drawing'),
      strokePoints: [{ x: point.x, y: point.y }, { x: point.x + 0.5, y: point.y + 0.5 }],
    });
    store.beginGesture('Draw');
    page.layers.push(layer);
    drag = { mode: 'pen', layer };
    redraw();
  }

  function updateStrokeBounds(layer) {
    const pts = layer.strokePoints || [];
    if (!pts.length) return;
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
    layer.x = minX;
    layer.y = minY;
    layer.w = Math.max(1, maxX - minX);
    layer.h = Math.max(1, maxY - minY);
  }

  function handleConnectorClick(point) {
    const page = store.activePage();
    if (!page) return;
    const hits = Geo.pickAt(page, point.x, point.y);
    const target = hits.find((layer) => layer.type === 'sticky');
    if (!target) {
      if (onConnectorHint) onConnectorHint();
      return;
    }
    if (!connectorFrom) {
      connectorFrom = target.id;
      toast('Now tap the note to connect to');
      return;
    }
    if (connectorFrom === target.id) {
      connectorFrom = null;
      return;
    }
    const layer = Model.makeLayer('connector', { fromId: connectorFrom, toId: target.id });
    store.addLayer(layer);
    connectorFrom = null;
    store.setTool('move');
  }

  async function placePhoto(point) {
    const image = await pickImage();
    if (!image) {
      store.setTool('move');
      return;
    }
    const file = store.activeFile();
    if (!file) return;
    const imageId = store.storeImage(file, image.dataUrl);
    const maxSide = 420;
    const ratio = image.width && image.height ? image.width / image.height : 1;
    let w = Math.min(maxSide, image.width || 320);
    let h = w / (ratio || 1);
    if (h > maxSide) {
      h = maxSide;
      w = h * ratio;
    }
    const layer = Model.makeLayer('frame', {
      name: image.name ? image.name.replace(/\.[^.]+$/, '') : 'Photo',
      x: Math.round(point.x - w / 2),
      y: Math.round(point.y - h / 2),
      w: Math.round(w),
      h: Math.round(h),
      radius: 0,
      fill: { type: 'image', imageId, imageMode: 'fill' },
    });
    store.addLayer(layer);
    store.setTool('move');
  }

  function sampleColor(local) {
    try {
      const px = Math.round(local.x * dpr);
      const py = Math.round(local.y * dpr);
      const data = ctx.getImageData(px, py, 1, 1).data;
      const hex = `#${[data[0], data[1], data[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      drag.color = hex;
      if (!loupe) {
        loupe = el('div', { class: 'loupe' });
        host.append(loupe);
      }
      loupe.style.left = `${local.x + 18}px`;
      loupe.style.top = `${local.y - 18}px`;
      loupe.style.background = hex;
      loupe.textContent = hex.toUpperCase();
    } catch (err) {
      /* tainted canvas — sampling unavailable */
    }
  }

  function applySampledColor() {
    if (loupe) {
      loupe.remove();
      loupe = null;
    }
    const color = drag && drag.color;
    if (color && store.state.selection.length) {
      store.changeLayers('Eyedropper', [...store.state.selection], { fill: { type: 'solid', color } });
      toast(`Picked ${color.toUpperCase()}`);
    }
  }

  /* ------------------------------------------------------------- text editor */

  function startTextEdit(layer, options = {}) {
    const file = store.activeFile();
    const page = store.activePage();
    if (!file || !page) return;
    if (!layer) return;
    finishTextEdit();

    const left = pageToScreen(view, layer.x, layer.y).x;
    const top = pageToScreen(view, layer.x, layer.y).y;
    const width = Math.max(40, layer.w * view.zoom);
    const height = Math.max(24, layer.h * view.zoom);

    textEditor = el('div', {
      class: 'text-editor',
      contenteditable: 'true',
      spellcheck: 'false',
      style: {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        minHeight: `${height}px`,
        font: `${layer.text.fontWeight} ${layer.text.fontSize * view.zoom}px ${layer.text.fontFamily}`,
        lineHeight: String(layer.text.lineHeight),
        color: layer.fill && layer.fill.type === 'solid' ? layer.fill.color : '#15151c',
        textAlign: layer.text.align || 'left',
        letterSpacing: `${(layer.text.letterSpacing || 0) * view.zoom}px`,
      },
    });
    textEditor.textContent = layer.text.content || '';
    host.append(textEditor);
    store.beginGesture('Edit text');

    const commit = () => {
      if (!textEditor) return;
      const content = textEditor.textContent;
      store.patchLayer(layer.id, { text: { content } }, { live: true });
      redraw();
    };

    textEditor.addEventListener('input', commit);
    textEditor.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finishTextEdit();
      } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        finishTextEdit();
      }
      event.stopPropagation();
    });
    textEditor.addEventListener('blur', () => finishTextEdit());

    setTimeout(() => {
      if (!textEditor) return;
      textEditor.focus();
      const range = document.createRange();
      range.selectNodeContents(textEditor);
      if (!options.selectAll) range.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }, 10);
  }

  function finishTextEdit() {
    if (!textEditor) return;
    const node = textEditor;
    textEditor = null;
    node.removeEventListener('blur', finishTextEdit);
    node.remove();
    store.endGesture();
    redraw();
  }

  /* ----------------------------------------------------------------- events */

  function onWheel(event) {
    event.preventDefault();
    const local = localPoint(event);
    if (event.ctrlKey || event.metaKey) {
      zoomAt(local, Math.exp(-event.deltaY * 0.0018));
    } else if (Math.abs(event.deltaX) > Math.abs(event.deltaY) && Math.abs(event.deltaX) > 0) {
      view.x -= event.deltaX;
      redraw();
    } else {
      view.x -= event.deltaX || 0;
      view.y -= event.deltaY;
      redraw();
    }
  }

  function onDoubleClick(event) {
    const page = store.activePage();
    if (!page) return;
    const local = localPoint(event);
    const point = screenToPage(view, local.x, local.y);
    const hits = Geo.pickAt(page, point.x, point.y);
    if (!hits.length) return;
    const top = hits[0];
    if (top.type === 'text' || top.type === 'sticky') {
      store.select([top.id]);
      startTextEdit(top, { selectAll: false });
      return;
    }
    // Enter a group: select the child under the pointer.
    store.select([top.id]);
  }

  function onContextMenu(event) {
    event.preventDefault();
    if (options.onContextMenu) options.onContextMenu(event);
  }

  function onKeyDown(event) {
    if (event.code === 'Space' && !event.repeat) {
      spaceDown = true;
      canvas.style.cursor = 'grab';
    }
  }

  function onKeyUp(event) {
    if (event.code === 'Space') {
      spaceDown = false;
      canvas.style.cursor = defaultCursor();
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('dblclick', onDoubleClick);
  canvas.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  canvas.style.cursor = defaultCursor();

  const observer = new ResizeObserver(() => resize());
  observer.observe(host);
  resize();

  return {
    canvas,
    host,
    view,
    redraw,
    resize,
    fitToContent,
    fitBox,
    zoomBy,
    setZoom,
    zoomToLayer,
    centerOnPagePoint,
    startTextEdit,
    finishTextEdit,
    setLinkLines(next) {
      linkLines = next;
      redraw();
    },
    setCursor() {
      canvas.style.cursor = defaultCursor();
    },
    getSize() {
      return { width: cssWidth, height: cssHeight };
    },
    destroy() {
      observer.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDoubleClick);
      canvas.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      if (textEditor) textEditor.remove();
      canvas.remove();
    },
  };
}

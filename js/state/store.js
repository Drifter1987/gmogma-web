/**
 * The single source of truth. UI modules subscribe, call the exported
 * mutations, and re-render. Undo works on whole-document snapshots, which is
 * cheap enough at this scale and never loses a detail.
 */
import { uid, deepClone, debounce } from '../core/utils.js';
import * as Model from '../core/model.js';
import * as Geo from '../core/geometry.js';
import * as TextMod from '../core/text.js';
import * as Persist from './persistence.js';

export const DEFAULT_SETTINGS = {
  canvasWidth: 390,
  canvasHeight: 844,
  canvasBackground: '#ffffff',
  showGrid: true,
  snapLayers: true,
  snapGuides: true,
  snapPixel: true,
  showRulers: false,
  palette: [],
  homeView: 'recents',
  homeSort: 'edited',
  homeLayout: 'grid',
};

export const state = {
  ready: false,
  files: [],
  settings: { ...DEFAULT_SETTINGS },
  fileId: null,
  pageId: null,
  selection: [],
  tool: 'move',
  view: { x: 160, y: 110, zoom: 1 },
  clipboard: null,
  activeCommentId: null,
  pendingFrameId: null,
  ui: { tab: 'recents', query: '', layout: 'grid', sort: 'edited', listView: false },
  history: new Map(),
  gesture: null,
  dirty: new Set(),
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(reason) {
  for (const fn of listeners) {
    try {
      fn(reason);
    } catch (err) {
      console.error(err);
    }
  }
}

/* ------------------------------------------------------------------ storage */

const flushSaves = debounce(async () => {
  const ids = [...state.dirty];
  state.dirty.clear();
  for (const id of ids) {
    const file = getFile(id);
    if (file) await Persist.saveFile(file);
  }
}, 450);

function scheduleSave(file) {
  if (!file) return;
  state.dirty.add(file.id);
  flushSaves();
}

export function flushPersistence() {
  flushSaves.flush();
}

function touchFile(file) {
  if (file) file.updatedAt = Date.now();
}

/* ---------------------------------------------------------------- snapshots */

function snapshotOf(file) {
  return JSON.stringify({
    pages: file.pages,
    canvas: file.canvas,
    styles: file.styles || [],
    guides: file.guides || [],
    links: file.links || [],
  });
}

function applySnapshot(file, snap) {
  const data = JSON.parse(snap);
  file.pages = data.pages;
  file.canvas = data.canvas;
  file.styles = data.styles || [];
  file.guides = data.guides || [];
  file.links = data.links || [];
  const page = file.pages.find((p) => p.id === state.pageId) || file.pages[0];
  state.pageId = page ? page.id : null;
  const current = activePage();
  if (current) state.selection = state.selection.filter((id) => Model.findLayer(current, id));
  else state.selection = [];
}

const autoVersion = debounce((fileId) => {
  const file = getFile(fileId);
  if (!file) return;
  pushVersion(file, 'Autosaved');
}, 9000);

export function pushVersion(file, label) {
  if (!file) return;
  const entry = { id: uid('version'), ts: Date.now(), label, data: JSON.parse(snapshotOf(file)) };
  file.versions = [entry, ...(file.versions || [])].slice(0, 30);
  scheduleSave(file);
  emit('versions');
}

/* --------------------------------------------------------------------- init */

export async function init() {
  const { files, settings } = await Persist.loadAll();
  state.files = (files || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  for (const file of state.files) normalizeLinks(file);
  if (settings) state.settings = { ...DEFAULT_SETTINGS, ...settings };
  state.ui.tab = state.settings.homeView || 'recents';
  state.ui.layout = state.settings.homeLayout || 'grid';
  state.ui.sort = state.settings.homeSort || 'edited';

  if (!state.files.length) {
    const starter = createFile({ name: 'Welcome to gmogma', open: false });
    seedWelcome(starter);
    await Persist.saveFile(starter);
  }
  state.ready = true;
  emit('files');
}

/** A small opening design so Home is never an empty grid. */
function seedWelcome(file) {
  const page = file.pages[0];
  const frame = page.layers[0];
  frame.fill = { ...frame.fill, type: 'gradient', angle: 150, stops: [
    { color: '#1b1030', opacity: 1 },
    { color: '#0b0b0f', opacity: 1 },
  ] };
  frame.radius = 0;
  const title = Model.makeLayer('text', {
    name: 'Title',
    x: 40,
    y: 96,
    w: 310,
    h: 120,
    text: { content: 'Design it here.', fontSize: 44, fontWeight: 700, lineHeight: 1.15, sizing: 'auto-height' },
    fill: { type: 'solid', color: '#ffffff' },
  });
  const body = Model.makeLayer('text', {
    name: 'Body',
    x: 40,
    y: 226,
    w: 300,
    h: 60,
    text: { content: 'Frames, shapes, text and gradients — then export a PNG or a PDF.', fontSize: 16, fontWeight: 400, lineHeight: 1.45, sizing: 'auto-height' },
    fill: { type: 'solid', color: '#a9a4c8' },
  });
  const dot = Model.makeLayer('ellipse', {
    name: 'Glow',
    x: 210,
    y: 420,
    w: 260,
    h: 260,
    fill: { type: 'solid', color: '#7b61ff' },
    opacity: 0.35,
    blur: 40,
  });
  const card = Model.makeLayer('rect', {
    name: 'Card',
    x: 40,
    y: 360,
    w: 200,
    h: 120,
    radius: 20,
    fill: { type: 'gradient', angle: 135, stops: [
      { color: '#7b61ff', opacity: 1 },
      { color: '#ff7a59', opacity: 1 },
    ] },
    shadow: { enabled: true, x: 0, y: 12, blur: 24, color: '#00000088' },
  });
  frame.children.push(dot, card, title, body);
  frame.autoLayout = { ...frame.autoLayout, enabled: false };
}

/* -------------------------------------------------------------------- reads */

export function getFile(id) {
  return state.files.find((file) => file.id === id) || null;
}

export function activeFile() {
  return getFile(state.fileId);
}

export function activePage() {
  const file = activeFile();
  if (!file) return null;
  return file.pages.find((page) => page.id === state.pageId) || file.pages[0] || null;
}

export function selectionLayers() {
  const page = activePage();
  if (!page) return [];
  return state.selection.map((id) => Model.findLayer(page, id)).filter(Boolean);
}

export function visibleFiles() {
  const tab = state.ui.tab;
  if (tab === 'trash') return state.files.filter((f) => f.trashed);
  if (tab === 'starred') return state.files.filter((f) => !f.trashed && f.starred);
  return state.files.filter((f) => !f.trashed);
}

/* ------------------------------------------------------------ file lifecycle */

export function createFile(options = {}) {
  const settings = state.settings;
  const type = options.type || 'design';
  const file = Model.makeFile({
    name: options.name || (type === 'board' ? 'Untitled board' : 'Untitled design'),
    type,
    width: settings.canvasWidth,
    height: settings.canvasHeight,
    background: type === 'board' ? '#141420' : settings.canvasBackground,
  });

  if (type === 'design') {
    const frame = Model.makeLayer('frame', {
      name: 'Frame 1',
      x: 0,
      y: 0,
      w: settings.canvasWidth,
      h: settings.canvasHeight,
      fill: { type: 'solid', color: '#ffffff' },
    });
    file.pages[0].layers.push(frame);
  }

  state.files.unshift(file);
  scheduleSave(file);
  emit('files');
  if (options.open !== false) openFile(file.id);
  return file;
}

export function duplicateFile(id) {
  const source = getFile(id);
  if (!source) return null;
  const copy = deepClone(source);
  copy.id = uid('file');
  copy.name = `${source.name} copy`;
  copy.createdAt = Date.now();
  copy.updatedAt = Date.now();
  copy.starred = false;
  copy.trashed = false;
  copy.trashedAt = null;
  copy.versions = [];
  copy.comments = (source.comments || []).map((comment) => ({
    ...deepClone(comment),
    id: uid('comment'),
  }));
  const pageIdMap = new Map();
  copy.pages = copy.pages.map((page) => {
    const nextId = uid('page');
    pageIdMap.set(page.id, nextId);
    const remap = (layer) => {
      layer.id = uid(layer.type || 'layer');
      if (layer.children) layer.children.forEach(remap);
    };
    page.layers.forEach(remap);
    return { ...page, id: nextId };
  });
  copy.links = [];
  state.files.unshift(copy);
  scheduleSave(copy);
  emit('files');
  return copy;
}

export function renameFile(id, name) {
  const file = getFile(id);
  if (!file) return;
  file.name = String(name || '').trim() || file.name;
  touchFile(file);
  scheduleSave(file);
  emit('files');
}

export function toggleStar(id) {
  const file = getFile(id);
  if (!file) return;
  file.starred = !file.starred;
  scheduleSave(file);
  emit('files');
}

export function trashFile(id) {
  const file = getFile(id);
  if (!file) return;
  file.trashed = true;
  file.trashedAt = Date.now();
  scheduleSave(file);
  emit('files');
}

export function restoreFile(id) {
  const file = getFile(id);
  if (!file) return;
  file.trashed = false;
  file.trashedAt = null;
  scheduleSave(file);
  emit('files');
}

export function deleteFileForever(id) {
  state.files = state.files.filter((file) => file.id !== id);
  state.history.delete(id);
  Persist.removeFileRecord(id);
  if (state.fileId === id) closeFile();
  emit('files');
}

export function emptyTrash() {
  const removed = state.files.filter((file) => file.trashed);
  if (!removed.length) return 0;

  const ids = removed.map((file) => file.id);
  state.files = state.files.filter((file) => !file.trashed);
  for (const id of ids) {
    state.history.delete(id);
    state.dirty.delete(id);
    Persist.removeFileRecord(id);
  }
  if (state.fileId && ids.includes(state.fileId)) closeFile();
  emit('files');
  return removed.length;
}

export function openFile(id) {
  const file = getFile(id);
  if (!file) return;
  normalizeLinks(file);
  state.fileId = id;
  state.pageId = file.pages[0] ? file.pages[0].id : null;
  state.selection = [];
  state.tool = 'move';
  state.activeCommentId = null;
  state.pendingFrameId = file.pages[0] && file.pages[0].layers[0] ? file.pages[0].layers[0].id : null;
  emit('open');
}

export function closeFile() {
  const file = activeFile();
  if (file) scheduleSave(file);
  flushPersistence();
  state.fileId = null;
  state.pageId = null;
  state.selection = [];
  state.gesture = null;
  emit('open');
}

/* -------------------------------------------------------------------- tools */

export function setTool(tool) {
  state.tool = tool;
  emit('tool');
}

export function setPage(pageId) {
  const file = activeFile();
  if (!file) return;
  if (!file.pages.some((p) => p.id === pageId)) return;
  state.pageId = pageId;
  state.selection = [];
  emit('page');
}

/* ------------------------------------------------------------------ history */

function historyFor(fileId) {
  let entry = state.history.get(fileId);
  if (!entry) {
    entry = { past: [], future: [] };
    state.history.set(fileId, entry);
  }
  return entry;
}

export function commit(label, fn) {
  const file = activeFile();
  if (!file) return;
  const before = snapshotOf(file);
  fn(file);
  const after = snapshotOf(file);
  if (before === after) {
    emit('change');
    return;
  }
  const history = historyFor(file.id);
  history.past.push({ label, snap: before, ts: Date.now() });
  if (history.past.length > 80) history.past.shift();
  history.future.length = 0;
  touchFile(file);
  scheduleSave(file);
  autoVersion(file.id);
  emit('change');
  emit('history');
}

export function beginGesture(label) {
  const file = activeFile();
  if (!file) return null;
  state.gesture = { fileId: file.id, label, snap: snapshotOf(file) };
  return state.gesture;
}

export function endGesture() {
  const gesture = state.gesture;
  state.gesture = null;
  if (!gesture) return;
  const file = getFile(gesture.fileId);
  if (!file) return;
  const after = snapshotOf(file);
  if (after === gesture.snap) {
    emit('change');
    return;
  }
  const history = historyFor(file.id);
  history.past.push({ label: gesture.label, snap: gesture.snap, ts: Date.now() });
  if (history.past.length > 80) history.past.shift();
  history.future.length = 0;
  touchFile(file);
  scheduleSave(file);
  autoVersion(file.id);
  emit('change');
  emit('history');
}

export function cancelGesture() {
  state.gesture = null;
}

/** Live update during a gesture: redraws without touching history or storage. */
export function touch() {
  emit('live');
}

/** Force the active file to disk — used after edits made directly on the model. */
export function persistNow() {
  const file = activeFile();
  if (!file) return;
  touchFile(file);
  scheduleSave(file);
  emit('change');
}

export function undo() {
  const file = activeFile();
  if (!file) return;
  const history = historyFor(file.id);
  const entry = history.past.pop();
  if (!entry) return;
  history.future.push({ label: entry.label, snap: snapshotOf(file), ts: Date.now() });
  applySnapshot(file, entry.snap);
  touchFile(file);
  scheduleSave(file);
  emit('change');
  emit('history');
}

export function redo() {
  const file = activeFile();
  if (!file) return;
  const history = historyFor(file.id);
  const entry = history.future.pop();
  if (!entry) return;
  history.past.push({ label: entry.label, snap: snapshotOf(file), ts: Date.now() });
  applySnapshot(file, entry.snap);
  touchFile(file);
  scheduleSave(file);
  emit('change');
  emit('history');
}

export function canUndo() {
  const file = activeFile();
  return !!(file && historyFor(file.id).past.length);
}

export function canRedo() {
  const file = activeFile();
  return !!(file && historyFor(file.id).future.length);
}

export function clearHistory() {
  if (state.fileId) state.history.delete(state.fileId);
  emit('history');
}

/* ---------------------------------------------------------------- selection */

export function select(ids, options = {}) {
  const next = new Set(options.additive ? state.selection : []);
  for (const id of ids) {
    if (options.toggle && next.has(id)) next.delete(id);
    else next.add(id);
  }
  state.selection = [...next];
  emit('selection');
}

export function clearSelection() {
  if (!state.selection.length) return;
  state.selection = [];
  emit('selection');
}

/* ------------------------------------------------------------ layer mutation */

function mergePatch(target, patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      target[key] &&
      typeof target[key] === 'object' &&
      !Array.isArray(target[key])
    ) {
      mergePatch(target[key], value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

export function patchLayers(ids, patch, options = {}) {
  const page = activePage();
  if (!page) return;
  const layers = ids.map((id) => Model.findLayer(page, id)).filter(Boolean);
  for (const layer of layers) {
    mergePatch(layer, patch);
    if (layer.type === 'text') TextMod.fitTextLayer(layer);
    if (layer.autoLayout && layer.autoLayout.enabled) Model.reflowAutoLayout(layer);
  }
  emit(options.live ? 'live' : 'change');
}

export function patchLayer(id, patch, options = {}) {
  patchLayers([id], patch, options);
}

/** Convenience: one undoable change to a set of layers. */
export function changeLayers(label, ids, patch) {
  commit(label, () => patchLayers(ids, patch, { live: true }));
}

export function addLayer(layer, options = {}) {
  const page = activePage();
  if (!page) return null;
  commit(`Add ${layer.name}`, () => {
    layer.name = Model.uniqueName(page, layer.name);
    let list = page.layers;
    if (options.parentId) {
      const parent = Model.findLayer(page, options.parentId);
      if (parent && parent.children) {
        list = parent.children;
        if (parent.autoLayout && parent.autoLayout.enabled) {
          list.push(layer);
          Model.reflowAutoLayout(parent);
          return;
        }
      }
    }
    list.push(layer);
  });
  select([layer.id]);
  return layer;
}

export function deleteSelection() {
  const page = activePage();
  if (!page || !state.selection.length) return;
  const ids = [...state.selection];
  commit('Delete', () => {
    for (const id of ids) Model.removeLayerById(page, id);
  });
  state.selection = [];
  emit('selection');
}

export function duplicateSelection() {
  const page = activePage();
  if (!page || !state.selection.length) return;
  const ids = [];
  commit('Duplicate', () => {
    const layers = selectionLayers();
    for (const layer of layers) {
      const info = Model.findParent(page, layer.id);
      const copy = Model.duplicateLayerDeep(layer, 16, 16);
      copy.name = `${layer.name} copy`;
      if (info) info.list.splice(info.index + 1, 0, copy);
      else page.layers.push(copy);
      ids.push(copy.id);
    }
  });
  state.selection = ids;
  emit('selection');
}

export function groupSelection() {
  const page = activePage();
  if (!page) return;
  const layers = selectionLayers();
  if (layers.length < 2) return;
  const box = Geo.boundsOfLayers(layers);
  const infos = layers.map((layer) => Model.findParent(page, layer.id)).filter(Boolean);
  const sharedParent = infos.length && infos.every((info) => info.parent === infos[0].parent);
  const insertAt = sharedParent ? Math.min(...infos.map((info) => info.index)) : page.layers.length;

  let group = null;
  commit('Group', () => {
    group = Model.makeLayer('group', {
      name: Model.uniqueName(page, 'Group'),
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
    });
    for (const layer of layers) Model.removeLayerById(page, layer.id);
    group.children = layers;
    const list = sharedParent ? infos[0].list : page.layers;
    list.splice(Math.min(insertAt, list.length), 0, group);
  });
  if (group) {
    state.selection = [group.id];
    emit('selection');
  }
}

export function ungroupSelection() {
  const page = activePage();
  if (!page) return;
  const groups = selectionLayers().filter((layer) => layer.type === 'group');
  if (!groups.length) return;
  const nextSelection = [];
  commit('Ungroup', () => {
    for (const group of groups) {
      const info = Model.findParent(page, group.id);
      const children = group.children || [];
      if (info) {
        info.list.splice(info.index, 1);
        info.list.splice(info.index, 0, ...children);
      } else {
        const index = page.layers.indexOf(group);
        page.layers.splice(index, 1, ...children);
      }
      nextSelection.push(...children.map((child) => child.id));
    }
  });
  state.selection = nextSelection;
  emit('selection');
}

export function reorderSelection(mode) {
  const page = activePage();
  if (!page || !state.selection.length) return;
  commit('Arrange', () => {
    const layers = selectionLayers();
    const ordered = mode === 'front' || mode === 'forward' ? layers : [...layers].reverse();
    for (const layer of ordered) {
      const info = Model.findParent(page, layer.id);
      if (!info) continue;
      const { list, index } = info;
      list.splice(index, 1);
      if (mode === 'front') list.push(layer);
      else if (mode === 'back') list.unshift(layer);
      else if (mode === 'forward') list.splice(Math.min(list.length, index + 1), 0, layer);
      else list.splice(Math.max(0, index - 1), 0, layer);
    }
  });
}

export function moveLayerInTree(layerId, targetId, position) {
  const page = activePage();
  if (!page || layerId === targetId) return;
  const target = Model.findLayer(page, targetId);
  if (!target) return;

  // Never drop a layer inside itself.
  if (target.children && target.children.some((child) => child.id === layerId)) return;

  commit('Reorder layers', () => {
    const info = Model.findParent(page, layerId);
    if (!info) return;
    const [layer] = info.list.splice(info.index, 1);

    if (position === 'into' && target.children) {
      target.children.push(layer);
      if (target.autoLayout && target.autoLayout.enabled) Model.reflowAutoLayout(target);
      return;
    }
    const targetInfo = Model.findParent(page, targetId);
    if (!targetInfo) {
      page.layers.push(layer);
      return;
    }
    targetInfo.list.splice(position === 'after' ? targetInfo.index + 1 : targetInfo.index, 0, layer);
    if (targetInfo.parent && targetInfo.parent.autoLayout && targetInfo.parent.autoLayout.enabled) {
      Model.reflowAutoLayout(targetInfo.parent);
    }
  });
}

export function renameLayer(id, name) {
  const page = activePage();
  if (!page) return;
  commit('Rename layer', () => {
    const layer = Model.findLayer(page, id);
    if (layer) layer.name = String(name || '').trim() || layer.name;
  });
}

export function toggleLock(id) {
  const page = activePage();
  if (!page) return;
  commit('Lock layer', () => {
    const layer = Model.findLayer(page, id);
    if (layer) layer.locked = !layer.locked;
  });
}

export function toggleVisible(id) {
  const page = activePage();
  if (!page) return;
  commit('Hide layer', () => {
    const layer = Model.findLayer(page, id);
    if (layer) layer.visible = !layer.visible;
  });
}

/* ---------------------------------------------------------------- clipboard */

export function copySelection() {
  const layers = selectionLayers();
  if (!layers.length) return false;
  state.clipboard = deepClone(layers);
  emit('clipboard');
  return true;
}

export function cutSelection() {
  if (copySelection()) deleteSelection();
}

export function pasteClipboard() {
  const page = activePage();
  if (!page || !state.clipboard || !state.clipboard.length) return;
  const ids = [];
  commit('Paste', () => {
    for (const layer of state.clipboard) {
      const copy = Model.duplicateLayerDeep(layer, 16, 16);
      page.layers.push(copy);
      ids.push(copy.id);
    }
  });
  state.selection = ids;
  emit('selection');
}

/* ------------------------------------------------------------------- images */

export function storeImage(file, dataUrl) {
  const id = uid('img');
  if (!file.images) file.images = {};
  file.images[id] = dataUrl;
  return id;
}

/* -------------------------------------------------------------------- pages */

export function addPage() {
  const file = activeFile();
  if (!file) return null;
  let page = null;
  commit('Add page', () => {
    page = Model.makePage(`Page ${file.pages.length + 1}`);
    file.pages.push(page);
  });
  if (page) setPage(page.id);
  return page;
}

export function renamePage(pageId, name) {
  const file = activeFile();
  if (!file) return;
  commit('Rename page', () => {
    const page = file.pages.find((p) => p.id === pageId);
    if (page) page.name = String(name || '').trim() || page.name;
  });
}

export function duplicatePage(pageId) {
  const file = activeFile();
  if (!file) return;
  const index = file.pages.findIndex((p) => p.id === pageId);
  if (index < 0) return;
  let copy = null;
  commit('Duplicate page', () => {
    const source = file.pages[index];
    copy = deepClone(source);
    copy.id = uid('page');
    copy.name = `${source.name} copy`;
    const remap = (layer) => {
      layer.id = uid(layer.type || 'layer');
      if (layer.children) layer.children.forEach(remap);
    };
    copy.layers.forEach(remap);
    file.pages.splice(index + 1, 0, copy);
  });
  if (copy) setPage(copy.id);
}

export function deletePage(pageId) {
  const file = activeFile();
  if (!file || file.pages.length <= 1) return false;
  const index = file.pages.findIndex((p) => p.id === pageId);
  if (index < 0) return false;
  commit('Delete page', () => {
    file.pages.splice(index, 1);
  });
  if (state.pageId === pageId) {
    const next = file.pages[Math.max(0, index - 1)] || file.pages[0];
    if (next) setPage(next.id);
  }
  return true;
}

export function movePage(pageId, targetId, position) {
  const file = activeFile();
  if (!file || pageId === targetId) return;
  const from = file.pages.findIndex((p) => p.id === pageId);
  if (from < 0) return;
  commit('Reorder pages', () => {
    const [page] = file.pages.splice(from, 1);
    let to = file.pages.findIndex((p) => p.id === targetId);
    if (to < 0) to = file.pages.length;
    file.pages.splice(position === 'after' ? to + 1 : to, 0, page);
  });
}

/* ------------------------------------------------------------- file settings */

export function setCanvasBackground(color) {
  const file = activeFile();
  if (!file) return;
  commit('Canvas background', () => {
    file.canvas.background = color;
  });
}

export function setExportSettings(patch) {
  const file = activeFile();
  if (!file) return;
  file.exportSettings = { ...(file.exportSettings || {}), ...patch };
  scheduleSave(file);
  emit('settings');
}

/** What the batch export sheet had picked, so the next visit starts there. */
export function updateBatchExport(patch) {
  const file = activeFile();
  if (!file) return;
  file.batchExport = { ...(file.batchExport || {}), ...patch };
  scheduleSave(file);
  emit('settings');
}

/* ------------------------------------------------------------------- guides */

export function addGuide(axis, pos) {
  const file = activeFile();
  if (!file) return;
  commit('Add guide', () => {
    file.guides = [...(file.guides || []), { id: uid('guide'), axis, pos: Math.round(pos) }];
  });
}

export function moveGuide(id, pos) {
  const file = activeFile();
  if (!file) return;
  const guide = (file.guides || []).find((g) => g.id === id);
  if (guide) guide.pos = Math.round(pos);
  touch();
}

export function removeGuide(id) {
  const file = activeFile();
  if (!file) return;
  commit('Remove guide', () => {
    file.guides = (file.guides || []).filter((guide) => guide.id !== id);
  });
}

/* ----------------------------------------------------------------- comments */

export function addComment(x, y, text) {
  const file = activeFile();
  if (!file) return null;
  const comment = Model.makeComment(x, y, text);
  file.comments = [...(file.comments || []), comment];
  touchFile(file);
  scheduleSave(file);
  emit('change');
  return comment;
}

export function replyToComment(commentId, text) {
  const file = activeFile();
  if (!file) return;
  const comment = (file.comments || []).find((c) => c.id === commentId);
  if (!comment) return;
  comment.messages.push({ id: uid('msg'), author: 'You', text, ts: Date.now() });
  touchFile(file);
  scheduleSave(file);
  emit('change');
}

export function toggleCommentResolved(commentId) {
  const file = activeFile();
  if (!file) return;
  const comment = (file.comments || []).find((c) => c.id === commentId);
  if (!comment) return;
  comment.resolved = !comment.resolved;
  scheduleSave(file);
  emit('change');
}

export function deleteComment(commentId) {
  const file = activeFile();
  if (!file) return;
  file.comments = (file.comments || []).filter((c) => c.id !== commentId);
  if (state.activeCommentId === commentId) state.activeCommentId = null;
  scheduleSave(file);
  emit('change');
}

export function setActiveComment(id) {
  state.activeCommentId = id;
  emit('comment');
}

/* ------------------------------------------------------------------- styles */

export function addStyle(style) {
  const file = activeFile();
  if (!file) return null;
  const entry = { id: uid('style'), ...style };
  commit('Add style', () => {
    file.styles = [...(file.styles || []), entry];
  });
  return entry;
}

export function deleteStyle(styleId) {
  const file = activeFile();
  if (!file) return;
  commit('Delete style', () => {
    file.styles = (file.styles || []).filter((style) => style.id !== styleId);
  });
}

export function applyStyle(styleId) {
  const file = activeFile();
  const page = activePage();
  if (!file || !page) return;
  const style = (file.styles || []).find((s) => s.id === styleId);
  if (!style) return;
  const ids = [...state.selection];
  if (!ids.length) return;
  commit(`Apply ${style.name}`, () => {
    for (const id of ids) {
      const layer = Model.findLayer(page, id);
      if (!layer) continue;
      if (style.type === 'color') {
        layer.fill = { ...layer.fill, type: 'solid', color: style.color };
      } else if (style.type === 'text' && layer.text) {
        layer.text = { ...layer.text, ...style.text };
        TextMod.fitTextLayer(layer);
      }
    }
  });
}

/* --------------------------------------------------------------- components */

export function createComponentFromSelection() {
  const file = activeFile();
  const page = activePage();
  if (!file || !page || state.selection.length !== 1) return;
  const layer = selectionLayers()[0];
  if (!layer || layer.isComponent) return;
  commit('Create component', () => {
    if (layer.type !== 'frame' && layer.type !== 'group') {
      layer.isComponent = true;
    } else {
      layer.isComponent = true;
    }
    layer.name = Model.uniqueName(page, `${layer.name} component`);
  });
}

export function placeInstance(componentId, x, y) {
  const file = activeFile();
  const page = activePage();
  if (!file || !page) return;
  const main = Model.findLayer(page, componentId);
  if (!main) return;
  const instance = Model.makeLayer('instance', {
    componentId,
    name: `${main.name} instance`,
    x,
    y,
    w: main.w,
    h: main.h,
  });
  addLayer(instance);
}

export function detachInstance(layerId) {
  const page = activePage();
  if (!page) return;
  const instance = Model.findLayer(page, layerId);
  if (!instance || instance.type !== 'instance') return;
  const main = Model.findLayer(page, instance.componentId);
  if (!main) return;
  commit('Detach instance', () => {
    const info = Model.findParent(page, layerId);
    const clone = Model.duplicateLayerDeep(main);
    clone.x = instance.x;
    clone.y = instance.y;
    clone.w = instance.w;
    clone.h = instance.h;
    clone.name = instance.name;
    clone.isComponent = false;
    if (info) info.list.splice(info.index, 1, clone);
    state.selection = [clone.id];
  });
  emit('selection');
}

export function componentList() {
  const page = activePage();
  if (!page) return [];
  return Model.flatten(page.layers).filter((layer) => layer.isComponent);
}

/* --------------------------------------------------------------- prototype */

/* --------------------------------------------------------------- prototype */

/** Every interaction a frame or hotspot carries, in the order it was added. */
export function interactionsFor(fromId) {
  const file = activeFile();
  if (!file) return [];
  return (file.links || []).filter((link) => link.from === fromId);
}

/** Older files hold one bare link per frame: give each a row of its own. */
function normalizeLinks(file) {
  if (!file) return;
  if (!Array.isArray(file.links)) file.links = [];
  for (const link of file.links) {
    if (!link.id) link.id = uid('link');
    if (!link.trigger) link.trigger = 'click';
    if (link.delay == null) link.delay = 0.6;
    if (!link.transition) link.transition = 'instant';
    if (link.duration == null) link.duration = 0.3;
    if (!link.easing) link.easing = 'ease-out';
    if (link.overlay == null) link.overlay = false;
    if (!link.position) link.position = 'center';
    if (link.dim == null) link.dim = true;
  }
}

export function addInteraction(fromId, toId) {
  const file = activeFile();
  if (!file || !toId) return null;
  const link = {
    id: uid('link'),
    from: fromId,
    to: toId,
    trigger: 'click',
    delay: 0.6,
    transition: 'instant',
    duration: 0.3,
    easing: 'ease-out',
    overlay: false,
    position: 'center',
    dim: true,
  };
  commit('Add interaction', () => {
    file.links = [...(file.links || []), link];
  });
  return link;
}

export function setInteractionOptions(id, patch, options = {}) {
  const file = activeFile();
  if (!file) return;
  const apply = () => {
    const link = (file.links || []).find((entry) => entry.id === id);
    if (link) Object.assign(link, patch);
  };
  if (options.live) {
    apply();
    touch();
    return;
  }
  commit('Change interaction', apply);
}

export function setInteractionTarget(id, toId) {
  const file = activeFile();
  if (!file || !toId) return;
  commit('Change interaction', () => {
    const link = (file.links || []).find((entry) => entry.id === id);
    if (link) link.to = toId;
  });
}

export function removeInteraction(id) {
  const file = activeFile();
  if (!file) return;
  commit('Remove interaction', () => {
    file.links = (file.links || []).filter((link) => link.id !== id);
  });
}

export function setInteractionOrder(fromId, orderedIds) {
  const file = activeFile();
  if (!file) return;
  const links = file.links || [];
  const mine = links.filter((link) => link.from === fromId);
  if (!mine.length) return;
  const ordered = (orderedIds || [])
    .map((id) => mine.find((link) => link.id === id))
    .filter(Boolean);
  for (const link of mine) if (!ordered.includes(link)) ordered.push(link);
  commit('Reorder interactions', () => {
    file.links = [...links.filter((link) => link.from !== fromId), ...ordered];
  });
}

export function linkFor(frameId) {
  return interactionsFor(frameId)[0] || null;
}

/* ----------------------------------------------------------------- versions */

export function saveNamedVersion(name) {
  const file = activeFile();
  if (!file) return;
  pushVersion(file, String(name || '').trim() || 'Saved version');
  emit('versions');
}

export function restoreVersion(versionId) {
  const file = activeFile();
  if (!file) return;
  const version = (file.versions || []).find((v) => v.id === versionId);
  if (!version) return;
  pushVersion(file, 'Before restore');
  applySnapshot(file, JSON.stringify(version.data));
  touchFile(file);
  scheduleSave(file);
  emit('change');
  emit('versions');
}

export function deleteVersion(versionId) {
  const file = activeFile();
  if (!file) return;
  file.versions = (file.versions || []).filter((v) => v.id !== versionId);
  scheduleSave(file);
  emit('versions');
}

/* ----------------------------------------------------------------- settings */

export function updateSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  Persist.saveSettings(state.settings);
  if (patch.homeView) state.ui.tab = patch.homeView;
  if (patch.homeLayout) state.ui.layout = patch.homeLayout;
  if (patch.homeSort) state.ui.sort = patch.homeSort;
  emit('settings');
}

/* ------------------------------------------------------------------ palette */

export function addPaletteColor(color) {
  const palette = [...(state.settings.palette || [])];
  const entry = {
    id: uid('colour'),
    name: `Colour ${palette.length + 1}`,
    color: color || '#7b61ff',
  };
  palette.push(entry);
  updateSettings({ palette });
  return entry;
}

export function renamePaletteColor(id, name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return;
  updateSettings({
    palette: (state.settings.palette || []).map((entry) =>
      entry.id === id ? { ...entry, name: trimmed } : entry,
    ),
  });
}

export function removePaletteColor(id) {
  updateSettings({ palette: (state.settings.palette || []).filter((entry) => entry.id !== id) });
}

/* --------------------------------------------------------------------- misc */

export function setHomeUi(patch) {
  Object.assign(state.ui, patch);
  emit('home');
}

export function searchQuery() {
  return (state.ui.query || '').trim().toLowerCase();
}

export function fileSearchResults() {
  const query = searchQuery();
  const base = visibleFiles();
  if (!query) return base;
  return base.filter((file) => {
    if (file.name.toLowerCase().includes(query)) return true;
    return Model.fileTextContent(file).includes(query);
  });
}

export function sortFiles(list) {
  const mode = state.ui.sort;
  const copy = [...list];
  if (mode === 'name') copy.sort((a, b) => a.name.localeCompare(b.name));
  else if (mode === 'created') copy.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  else copy.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return copy;
}

export { Model, Geo, TextMod, Persist };

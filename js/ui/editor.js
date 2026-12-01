/**
 * The editor shell: top bar, stage, panels, tool pill, keyboard shortcuts and
 * the file menu. Everything it shows comes from the store.
 */
import {
  el,
  icon,
  iconButton,
  contextMenu,
  toast,
  openSheet,
  promptDialog,
  confirmDialog,
} from './dom.js';
import * as store from '../state/store.js';
import * as Model from '../core/model.js';
import * as Geo from '../core/geometry.js';
import { createCanvasController } from './canvas.js';
import { createLayersPanel } from './layers.js';
import { createInspector } from './inspector.js';
import { openPresent } from './present.js';
import {
  openSettingsSheet,
  openShortcutsSheet,
  openVersionHistorySheet,
  openFindSheet,
  openCommentThread,
  openCommentsSheet,
  openBatchExportSheet,
} from './dialogs.js';
import { exportPagePDFBlob, shareOrDownload } from '../core/export.js';
import { isTypingTarget, formatBytes } from '../core/utils.js';

const DESIGN_TOOLS = [
  { tool: 'move', glyph: 'cursor', label: 'Move' },
  { tool: 'frame', glyph: 'frame', label: 'Frame' },
  { tool: 'rect', glyph: 'rect', label: 'Rectangle' },
  { tool: 'ellipse', glyph: 'ellipse', label: 'Ellipse' },
  { tool: 'line', glyph: 'line', label: 'Line' },
  { tool: 'arrow', glyph: 'arrow', label: 'Arrow' },
  { tool: 'star', glyph: 'starShape', label: 'Star' },
  { tool: 'polygon', glyph: 'polygon', label: 'Polygon' },
  { tool: 'text', glyph: 'text', label: 'Text' },
  { tool: 'photo', glyph: 'image', label: 'Photo' },
  { tool: 'comment', glyph: 'commentPlus', label: 'Comment' },
  { tool: 'eyedropper', glyph: 'eyedropper', label: 'Eyedropper' },
];

const BOARD_TOOLS = [
  { tool: 'move', glyph: 'cursor', label: 'Move' },
  { tool: 'sticky', glyph: 'sticky', label: 'Sticky note' },
  { tool: 'pen', glyph: 'pen', label: 'Pen' },
  { tool: 'connector', glyph: 'link', label: 'Connector' },
  { tool: 'text', glyph: 'text', label: 'Text' },
  { tool: 'comment', glyph: 'commentPlus', label: 'Comment' },
];

export function mountEditor(root) {
  const file0 = store.activeFile();
  if (!file0) return { destroy() {} };

  const container = el('div', { class: `editor ${file0.type === 'board' ? 'is-board' : ''}` });
  root.append(container);

  /* ------------------------------------------------------------------ chrome */

  const titleNode = el('button', { class: 'file-title', type: 'button' });
  const undoBtn = iconButton('undo', { title: 'Undo (⌘Z)', onClick: () => store.undo() });
  const redoBtn = iconButton('redo', { title: 'Redo (⇧⌘Z)', onClick: () => store.redo() });
  const zoomChip = el('button', { class: 'zoom-chip', type: 'button', text: '100%' });
  const layersToggle = iconButton('layers', {
    title: 'Layers',
    className: 'only-narrow',
    onClick: () => setPanel('layers'),
  });
  const inspectorToggle = iconButton('sliders', {
    title: 'Properties',
    className: 'only-narrow',
    onClick: () => setPanel('inspector'),
  });

  const topbar = el('header', { class: 'topbar' }, [
    iconButton('back', { title: 'Back to files', onClick: () => store.closeFile() }),
    layersToggle,
    titleNode,
    el('div', { class: 'topbar-spacer' }),
    undoBtn,
    redoBtn,
    zoomChip,
    iconButton('present', { title: 'Present', className: 'wide-only', onClick: () => startPresent() }),
    inspectorToggle,
    iconButton('more', { title: 'More', onClick: (event) => openFileMenu(event) }),
  ]);

  const layersPanelEl = el('aside', { class: 'panel layers-panel' });
  const inspectorEl = el('aside', { class: 'panel inspector-panel' });
  const canvasHost = el('div', { class: 'canvas-host' });
  const scrim = el('div', { class: 'scrim', onclick: () => setPanel(null) });
  const toolPill = el('div', { class: 'tool-pill' });

  const stage = el('div', { class: 'stage' }, [canvasHost, layersPanelEl, inspectorEl, scrim]);
  container.append(topbar, stage, toolPill);

  /* ------------------------------------------------------------------ canvas */

  const canvasCtl = createCanvasController({
    host: canvasHost,
    onViewChange: (view) => {
      zoomChip.textContent = `${Math.round(view.zoom * 100)}%`;
    },
    onCreateComment: ({ point, existing }) => handleComment(point, existing),
  });

  const layersPanel = createLayersPanel(layersPanelEl, {
    onZoomTo: (layerId) => canvasCtl.zoomToLayer(layerId),
    onClose: () => setPanel(null),
    onPlaceInstance: (componentId) => placeInstance(componentId),
  });

  const inspector = createInspector(inspectorEl, {
    onLinksChanged: () => updateLinkLines(),
  });

  /* ------------------------------------------------------------------ panels */

  function setPanel(name) {
    const target = name === 'layers' ? layersPanelEl : name === 'inspector' ? inspectorEl : null;
    const other = name === 'layers' ? inspectorEl : layersPanelEl;
    other.classList.remove('open');
    if (target) target.classList.toggle('open');
    const open = !!(target && target.classList.contains('open'));
    scrim.classList.toggle('show', open);
    // A drawer that closes with focus still inside it can pull the stage's
    // scroll offset along with it, so drop focus and reset the scroll.
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    stage.scrollLeft = 0;
    stage.scrollTop = 0;
  }

  /* -------------------------------------------------------------------- tools */

  function buildTools() {
    const tools = store.activeFile().type === 'board' ? BOARD_TOOLS : DESIGN_TOOLS;
    toolPill.innerHTML = '';
    for (const item of tools) {
      toolPill.append(
        el(
          'button',
          {
            class: `tool ${store.state.tool === item.tool ? 'is-active' : ''}`,
            type: 'button',
            title: item.label,
            'aria-label': item.label,
            dataset: { tool: item.tool },
            onclick: () => store.setTool(item.tool),
          },
          [icon(item.glyph, 18)],
        ),
      );
    }
  }

  function updateTools() {
    for (const button of toolPill.children) {
      button.classList.toggle('is-active', button.dataset.tool === store.state.tool);
    }
  }

  /* -------------------------------------------------------------------- chrome */

  function updateChrome() {
    const file = store.activeFile();
    if (!file) return;
    titleNode.textContent = file.name;
    titleNode.title = `${file.name} — tap to rename`;
    undoBtn.disabled = !store.canUndo();
    redoBtn.disabled = !store.canRedo();
    zoomChip.textContent = `${Math.round(store.state.view.zoom * 100)}%`;
  }

  function updateLinkLines() {
    const page = store.activePage();
    const layers = store.selectionLayers();
    if (!page || layers.length !== 1) {
      canvasCtl.setLinkLines(null);
      return;
    }
    const frame = layers[0];
    const lines = [];
    for (const link of store.interactionsFor(frame.id)) {
      const target = Model.findLayer(page, link.to);
      if (target) lines.push({ a: Geo.layerCenter(frame), b: Geo.layerCenter(target) });
    }
    canvasCtl.setLinkLines(lines.length ? lines : null);
  }

  /* --------------------------------------------------------------------- menu */

  async function renameFile() {
    const file = store.activeFile();
    const name = await promptDialog({ title: 'Rename file', label: 'Name', value: file.name });
    if (name) store.renameFile(file.id, name);
  }

  function openCanvasBackground() {
    const file = store.activeFile();
    const input = el('input', { type: 'color', class: 'color-input big', value: file.canvas.background });
    input.addEventListener('input', () => store.setCanvasBackground(input.value));
    const body = el('div', { class: 'stack' }, [
      el('p', { class: 'insp-note', text: 'The colour behind the artboard for this file.' }),
      el('div', { class: 'center' }, [input]),
    ]);
    openSheet({ title: 'Canvas background', body, size: 'sm' });
  }

  function zoomMenu(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const apply = (zoom) => () => canvasCtl.setZoom(zoom);
    contextMenu(
      [
        { label: 'Zoom in', icon: 'plus', onSelect: () => canvasCtl.zoomBy(1.2) },
        { label: 'Zoom out', icon: 'line', onSelect: () => canvasCtl.zoomBy(1 / 1.2) },
        { separator: true },
        { label: '50%', onSelect: apply(0.5) },
        { label: '100%', onSelect: apply(1) },
        { label: '200%', onSelect: apply(2) },
        { separator: true },
        { label: 'Fit to screen', icon: 'frame', onSelect: () => canvasCtl.fitToContent() },
      ],
      { x: rect.left, y: rect.bottom + 6 },
    );
  }

  function openFileMenu(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const file = store.activeFile();
    contextMenu(
      [
        { label: 'Rename file', icon: 'pencil', onSelect: renameFile },
        { label: 'Duplicate file', icon: 'copy', onSelect: () => store.duplicateFile(file.id) },
        { label: 'Canvas background…', icon: 'square', onSelect: openCanvasBackground },
        { separator: true },
        {
          label: 'Find layers',
          icon: 'find',
          onSelect: () => openFindSheet({ onJump: (id) => canvasCtl.zoomToLayer(id) }),
        },
        { label: 'Version history', icon: 'versions', onSelect: () => openVersionHistorySheet() },
        {
          label: 'Comments',
          icon: 'comment',
          onSelect: () => openCommentsSheet((x, y) => canvasCtl.centerOnPagePoint(x, y)),
        },
        { label: 'Present', icon: 'present', onSelect: () => startPresent() },
        { separator: true },
        {
          label: 'Export page as PDF',
          icon: 'export',
          onSelect: async () => {
            const page = store.activePage();
            toast('Building PDF…');
            const result = await exportPagePDFBlob(store.activeFile(), page, { scale: 2 });
            await shareOrDownload(result.blob, result.name);
            toast(`Exported ${result.pageCount} page PDF · ${formatBytes(result.blob.size)}`);
          },
        },
        { label: 'Batch export…', icon: 'export', onSelect: () => openBatchExportSheet() },
        { label: 'Settings', icon: 'gear', onSelect: () => openSettingsSheet() },
        { label: 'Keyboard shortcuts', icon: 'keyboard', onSelect: () => openShortcutsSheet() },
        { separator: true },
        {
          label: 'Close file',
          icon: 'back',
          onSelect: () => store.closeFile(),
        },
      ],
      { x: Math.max(8, rect.right - 240), y: rect.bottom + 6 },
    );
  }

  /* -------------------------------------------------------------------- other */

  function placeInstance(componentId) {
    const page = store.activePage();
    const main = Model.findLayer(page, componentId);
    if (!main) return;
    const view = store.state.view;
    const size = canvasCtl.getSize();
    const cx = (size.width / 2 - view.x) / view.zoom;
    const cy = (size.height / 2 - view.y) / view.zoom;
    store.placeInstance(componentId, Math.round(cx - main.w / 2), Math.round(cy - main.h / 2));
  }

  function startPresent() {
    const layers = store.selectionLayers();
    const page = store.activePage();
    const file = store.activeFile();
    const startId = layers.length === 1 && layers[0].type === 'frame' ? layers[0].id : null;
    openPresent(startId);
  }

  function handleComment(point, existing) {
    if (existing) {
      store.setActiveComment(existing.id);
      openCommentThread(existing.id);
      return;
    }
    if (!point) return;
    const comment = store.addComment(point.x, point.y, '');
    store.setActiveComment(comment.id);
    openCommentThread(comment.id, { fresh: true });
    store.setTool('move');
  }

  /* ---------------------------------------------------------------- keyboard */

  function onKeyDown(event) {
    if (isTypingTarget(event.target)) return;
    const meta = event.metaKey || event.ctrlKey;
    const key = event.key;
    const lower = key.toLowerCase();

    if (key === 'Escape') {
      if (layersPanelEl.classList.contains('open') || inspectorEl.classList.contains('open')) {
        setPanel(null);
      } else {
        canvasCtl.finishTextEdit();
        store.clearSelection();
      }
      return;
    }

    if (meta && lower === 'z') {
      event.preventDefault();
      if (event.shiftKey) store.redo();
      else store.undo();
      return;
    }
    if (meta && lower === 'y') {
      event.preventDefault();
      store.redo();
      return;
    }
    if (meta && lower === 'c') {
      event.preventDefault();
      store.copySelection();
      return;
    }
    if (meta && lower === 'x') {
      event.preventDefault();
      store.cutSelection();
      return;
    }
    if (meta && lower === 'v') {
      event.preventDefault();
      store.pasteClipboard();
      return;
    }
    if (meta && lower === 'd') {
      event.preventDefault();
      store.duplicateSelection();
      return;
    }
    if (meta && lower === 'a') {
      event.preventDefault();
      const page = store.activePage();
      if (page) store.select(page.layers.map((layer) => layer.id));
      return;
    }
    if (meta && lower === 'g') {
      event.preventDefault();
      if (event.shiftKey) store.ungroupSelection();
      else store.groupSelection();
      return;
    }
    if (meta && (key === ']' || key === '}')) {
      event.preventDefault();
      store.reorderSelection(event.shiftKey ? 'front' : 'forward');
      return;
    }
    if (meta && (key === '[' || key === '{')) {
      event.preventDefault();
      store.reorderSelection(event.shiftKey ? 'back' : 'backward');
      return;
    }
    if (meta && lower === 'f') {
      event.preventDefault();
      openFindSheet({ onJump: (id) => canvasCtl.zoomToLayer(id) });
      return;
    }

    if (key === 'Backspace' || key === 'Delete') {
      if (store.state.selection.length) {
        event.preventDefault();
        store.deleteSelection();
      }
      return;
    }

    if (key.startsWith('Arrow')) {
      if (!store.state.selection.length) return;
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
      const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
      store.commit('Nudge', () => {
        for (const layer of store.selectionLayers()) Model.shiftTree(layer, dx, dy);
      });
      return;
    }

    if (key === '+' || key === '=') {
      canvasCtl.zoomBy(1.2);
      return;
    }
    if (key === '-' || key === '_') {
      canvasCtl.zoomBy(1 / 1.2);
      return;
    }
    if (key === '0') {
      canvasCtl.fitToContent();
      return;
    }
    if (key === 'Enter') {
      const layers = store.selectionLayers();
      if (layers.length === 1 && (layers[0].type === 'text' || layers[0].type === 'sticky')) {
        event.preventDefault();
        canvasCtl.startTextEdit(layers[0], { selectAll: false });
      }
      return;
    }

    if (meta || event.altKey) return;

    const toolKey = {
      v: 'move',
      f: 'frame',
      r: 'rect',
      o: 'ellipse',
      t: 'text',
      l: 'line',
      a: 'arrow',
      s: 'sticky',
      p: 'pen',
      c: 'comment',
      i: 'eyedropper',
      g: 'frame',
    }[lower];
    if (toolKey) {
      const available = (store.activeFile().type === 'board' ? BOARD_TOOLS : DESIGN_TOOLS).some(
        (item) => item.tool === toolKey,
      );
      if (available) store.setTool(toolKey);
    }
  }

  /* -------------------------------------------------------------- subscribe */

  function onStore(reason) {
    switch (reason) {
      case 'change':
        canvasCtl.redraw();
        inspector.refresh();
        layersPanel.refresh();
        updateChrome();
        updateLinkLines();
        break;
      case 'live':
        canvasCtl.redraw();
        break;
      case 'selection':
        canvasCtl.redraw();
        inspector.refresh();
        layersPanel.refresh();
        updateChrome();
        updateLinkLines();
        break;
      case 'tool':
        updateTools();
        canvasCtl.setCursor();
        break;
      case 'settings':
        canvasCtl.redraw();
        inspector.refresh();
        break;
      case 'page':
        canvasCtl.fitToContent();
        layersPanel.refresh();
        inspector.refresh();
        updateChrome();
        break;
      case 'history':
        updateChrome();
        break;
      case 'files':
        updateChrome();
        break;
      case 'comment':
        canvasCtl.redraw();
        break;
      case 'versions':
        break;
      default:
        break;
    }
  }

  const unsubscribe = store.subscribe(onStore);

  zoomChip.addEventListener('click', (event) => zoomMenu(event));
  titleNode.addEventListener('click', renameFile);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('beforeunload', () => store.flushPersistence());

  buildTools();
  updateChrome();
  inspector.refresh();
  layersPanel.refresh();

  requestAnimationFrame(() => {
    canvasCtl.resize();
    canvasCtl.fitToContent();
    store.flushPersistence();
  });

  return {
    destroy() {
      unsubscribe();
      window.removeEventListener('keydown', onKeyDown);
      canvasCtl.destroy();
      store.flushPersistence();
      container.remove();
    },
  };
}

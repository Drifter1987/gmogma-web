/**
 * The layers drawer: pages, the layer tree with nesting, visibility and lock
 * toggles, drag reordering, component assets and styles.
 */
import { el, icon, iconButton, contextMenu, onLongPress, promptDialog, confirmDialog, toast } from './dom.js';
import * as store from '../state/store.js';
import * as Model from '../core/model.js';
import * as Geo from '../core/geometry.js';
import { TYPE_GLYPH } from '../core/model.js';

const GROUPISH = ['group', 'frame'];

export function createLayersPanel(container, options = {}) {
  const collapsed = new Set();
  let drag = null;
  let lastDragAt = 0;

  function refresh() {
    build();
  }

  function build() {
    container.innerHTML = '';
    const file = store.activeFile();
    const page = store.activePage();
    if (!file || !page) return;

    container.append(
      el('div', { class: 'panel-head' }, [
        el('h2', { text: 'Layers' }),
        el('div', { class: 'panel-head-actions' }, [
          iconButton('close', {
            title: 'Close panel',
            className: 'only-narrow',
            onClick: () => {
              if (options.onClose) options.onClose();
            },
          }),
        ]),
      ]),
    );

    const scroll = el('div', { class: 'panel-scroll' });

    /* ------------------------------------------------------------- pages */
    const pageList = el('ul', { class: 'page-list' });
    for (const entry of file.pages) {
      const isActive = entry.id === page.id;
      const row = el('li', { class: `page-row ${isActive ? 'is-active' : ''}`, dataset: { id: entry.id } }, [
        el('span', { class: 'page-dot' }),
        el('span', { class: 'page-name', text: entry.name }),
        el('span', { class: 'page-count', text: String(entry.layers.length) }),
      ]);
      row.addEventListener('click', () => store.setPage(entry.id));
      onLongPress(row, (position) => pageMenu(entry, position));
      pageList.append(row);
    }

    scroll.append(
      el('section', { class: 'lp-section' }, [
        el('header', { class: 'lp-head' }, [
          el('h3', { text: 'Pages' }),
          iconButton('plus', { title: 'Add page', size: 15, onClick: () => store.addPage() }),
        ]),
        pageList,
      ]),
    );

    /* ------------------------------------------------------------ layers */
    const tree = el('div', { class: 'layer-tree' });
    const renderList = (list, depth) => {
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const layer = list[i];
        tree.append(layerRow(layer, depth));
        if (layer.children && layer.children.length && !collapsed.has(layer.id)) {
          renderList(layer.children, depth + 1);
        }
      }
    };
    if (page.layers.length) renderList(page.layers, 0);
    else tree.append(el('p', { class: 'panel-empty', text: 'No layers yet. Use the tool pill to add one.' }));

    scroll.append(
      el('section', { class: 'lp-section' }, [
        el('header', { class: 'lp-head' }, [
          el('h3', { text: 'Layers' }),
          el('span', { class: 'lp-count', text: String(Model.flatten(page.layers).length) }),
        ]),
        tree,
      ]),
    );

    /* ------------------------------------------------------------- assets */
    const components = Model.flatten(page.layers).filter((layer) => layer.isComponent);
    if (components.length) {
      const list = el('div', { class: 'asset-grid' });
      for (const component of components) {
        list.append(
          el('button', {
            class: 'asset-chip',
            type: 'button',
            title: 'Place an instance',
            onclick: () => {
              if (options.onPlaceInstance) options.onPlaceInstance(component.id);
            },
          }, [icon('component', 14), el('span', { text: component.name })]),
        );
      }
      scroll.append(
        el('section', { class: 'lp-section' }, [
          el('header', { class: 'lp-head' }, [el('h3', { text: 'Assets' })]),
          list,
        ]),
      );
    }

    /* ------------------------------------------------------------- styles */
    const styles = file.styles || [];
    if (styles.length) {
      const list = el('div', { class: 'asset-grid' });
      for (const style of styles) {
        list.append(
          el('button', {
            class: 'asset-chip',
            type: 'button',
            title: style.name,
            onclick: () => store.applyStyle(style.id),
            oncontextmenu: (event) => {
              event.preventDefault();
              store.deleteStyle(style.id);
            },
          }, [
            el('span', {
              class: `style-dot ${style.type === 'text' ? 'is-text' : ''}`,
              style: style.type === 'color' ? { background: style.color } : {},
            }, style.type === 'text' ? [icon('text', 11)] : []),
            el('span', { text: style.name }),
          ]),
        );
      }
      scroll.append(
        el('section', { class: 'lp-section' }, [
          el('header', { class: 'lp-head' }, [el('h3', { text: 'Styles' })]),
          list,
        ]),
      );
    }

    container.append(scroll);
  }

  /* --------------------------------------------------------------- rows */

  function layerRow(layer, depth) {
    const selected = store.state.selection.includes(layer.id);
    const hasChildren = !!(layer.children && layer.children.length);
    const row = el('div', {
      class: `layer-row ${selected ? 'is-selected' : ''} ${layer.visible ? '' : 'is-hidden'} ${layer.locked ? 'is-locked' : ''}`,
      dataset: { id: layer.id },
      style: { paddingLeft: `${8 + depth * 14}px` },
    });

    if (hasChildren) {
      const toggle = el('button', {
        class: `disclosure ${collapsed.has(layer.id) ? 'is-collapsed' : ''}`,
        type: 'button',
        'aria-label': 'Collapse',
        onclick: (event) => {
          event.stopPropagation();
          if (collapsed.has(layer.id)) collapsed.delete(layer.id);
          else collapsed.add(layer.id);
          build();
        },
      }, [icon('chevronDown', 12)]);
      row.append(toggle);
    } else {
      row.append(el('span', { class: 'disclosure spacer' }));
    }

    row.append(
      el('span', { class: 'layer-glyph', text: TYPE_GLYPH[layer.type] || '▭' }),
      el('span', { class: 'layer-name', text: layer.name, title: layer.name }),
    );

    row.append(
      el('div', { class: 'layer-actions' }, [
        layer.isComponent ? el('span', { class: 'mini-mark', title: 'Component' }, [icon('component', 12)]) : null,
        el('button', {
          class: `mini ${layer.locked ? 'is-on' : ''}`,
          type: 'button',
          title: layer.locked ? 'Unlock' : 'Lock',
          onclick: (event) => {
            event.stopPropagation();
            store.toggleLock(layer.id);
          },
        }, [icon(layer.locked ? 'lock' : 'unlock', 13)]),
        el('button', {
          class: `mini ${layer.visible ? '' : 'is-on'}`,
          type: 'button',
          title: layer.visible ? 'Hide' : 'Show',
          onclick: (event) => {
            event.stopPropagation();
            store.toggleVisible(layer.id);
          },
        }, [icon(layer.visible ? 'eye' : 'eyeOff', 13)]),
      ]),
    );

    row.addEventListener('click', () => {
      if (Date.now() - lastDragAt < 400) return;
      store.select([layer.id]);
      if (options.onZoomTo) options.onZoomTo(layer.id);
    });

    onLongPress(row, (position) => layerMenu(layer, position));
    attachDrag(row, layer);
    return row;
  }

  /* --------------------------------------------------------------- menus */

  function pageMenu(page, position) {
    const file = store.activeFile();
    const index = file.pages.findIndex((entry) => entry.id === page.id);
    contextMenu(
      [
        {
          label: 'Rename page',
          icon: 'pencil',
          onSelect: async () => {
            const name = await promptDialog({ title: 'Rename page', label: 'Name', value: page.name });
            if (name) store.renamePage(page.id, name);
          },
        },
        { label: 'Duplicate page', icon: 'copy', onSelect: () => store.duplicatePage(page.id) },
        index > 0
          ? { label: 'Move up', icon: 'chevronDown', onSelect: () => store.movePage(page.id, file.pages[index - 1].id, 'before') }
          : null,
        index < file.pages.length - 1
          ? { label: 'Move down', icon: 'chevronDown', onSelect: () => store.movePage(page.id, file.pages[index + 1].id, 'after') }
          : null,
        { separator: true },
        {
          label: 'Delete page',
          icon: 'trash',
          danger: true,
          onSelect: async () => {
            if (file.pages.length <= 1) {
              toast('A file needs at least one page');
              return;
            }
            const ok = await confirmDialog({
              title: 'Delete page?',
              message: `“${page.name}” and everything on it will be removed. You can undo this.`,
              confirmLabel: 'Delete',
              danger: true,
            });
            if (ok) store.deletePage(page.id);
          },
        },
      ],
      position,
    );
  }

  function layerMenu(layer, position) {
    const file = store.activeFile();
    const page = store.activePage();
    const otherPages = file.pages.filter((entry) => entry.id !== page.id);
    const items = [
      {
        label: 'Rename',
        icon: 'pencil',
        onSelect: async () => {
          const name = await promptDialog({ title: 'Rename layer', label: 'Name', value: layer.name });
          if (name) store.renameLayer(layer.id, name);
        },
      },
      { label: 'Duplicate', icon: 'copy', onSelect: () => store.duplicateSelection() },
      { label: layer.locked ? 'Unlock' : 'Lock', icon: layer.locked ? 'unlock' : 'lock', onSelect: () => store.toggleLock(layer.id) },
      { label: layer.visible ? 'Hide' : 'Show', icon: layer.visible ? 'eyeOff' : 'eye', onSelect: () => store.toggleVisible(layer.id) },
      { separator: true },
      { label: 'Bring to front', icon: 'layers', hint: '⇧⌘]', onSelect: () => store.reorderSelection('front') },
      { label: 'Bring forward', icon: 'layers', hint: '⌘]', onSelect: () => store.reorderSelection('forward') },
      { label: 'Send backward', icon: 'layers', hint: '⌘[', onSelect: () => store.reorderSelection('backward') },
      { label: 'Send to back', icon: 'layers', hint: '⇧⌘[', onSelect: () => store.reorderSelection('back') },
      { separator: true },
      { label: 'Rotate 90° clockwise', icon: 'rotate', onSelect: () => callRotate(90) },
      { label: 'Rotate 90° counter-clockwise', icon: 'rotate', onSelect: () => callRotate(-90) },
      { label: 'Flip horizontally', icon: 'flipH', onSelect: () => callFlip('x') },
      { label: 'Flip vertically', icon: 'flipV', onSelect: () => callFlip('y') },
    ];

    if (layer.type === 'instance') {
      items.push({ separator: true });
      items.push({ label: 'Detach instance', icon: 'component', onSelect: () => store.detachInstance(layer.id) });
    }
    if (layer.isComponent) {
      items.push({ separator: true });
      items.push({ label: 'Place instance', icon: 'component', onSelect: () => options.onPlaceInstance && options.onPlaceInstance(layer.id) });
    }
    if (otherPages.length) {
      items.push({ separator: true });
      items.push({
        label: 'Move to page…',
        icon: 'folder',
        onSelect: () => {
          contextMenu(
            otherPages.map((entry) => ({
              label: entry.name,
              icon: 'folder',
              onSelect: () => moveSelectionToPage(entry.id),
            })),
            position,
          );
        },
      });
    }
    items.push({ separator: true });
    items.push({ label: 'Delete', icon: 'trash', danger: true, onSelect: () => store.deleteSelection() });

    contextMenu(items, position);
  }

  function callRotate(degrees) {
    store.commit('Rotate', () => {
      const layers = store.selectionLayers();
      if (!layers.length) return;
      const box = Geo.boundsOfLayers(layers);
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      for (const layer of layers) Geo.rotateTree(layer, cx, cy, degrees);
    });
  }

  function callFlip(axis) {
    store.commit('Flip', () => {
      for (const layer of store.selectionLayers()) Geo.flipTree(layer, axis);
    });
  }

  function moveSelectionToPage(targetPageId) {
    const page = store.activePage();
    const file = store.activeFile();
    if (!page || !file) return;
    const target = file.pages.find((entry) => entry.id === targetPageId);
    if (!target) return;
    store.commit('Move to page', () => {
      const ids = [...store.state.selection];
      for (const id of ids) {
        const removed = Model.removeLayerById(page, id);
        if (removed) target.layers.push(removed);
      }
    });
    store.clearSelection();
    toast(`Moved to ${target.name}`);
  }

  /* --------------------------------------------------------------- drag */

  function attachDrag(row, layer) {
    row.addEventListener('pointerdown', (event) => {
      if (event.target.closest('button')) return;
      drag = { id: layer.id, startX: event.clientX, startY: event.clientY, moved: false, row };
    });

    row.addEventListener('pointermove', (event) => {
      if (!drag || drag.id !== layer.id) return;
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 7) return;
        drag.moved = true;
        drag.row.classList.add('is-dragging');
      }
      const target = document.elementFromPoint(event.clientX, event.clientY);
      const targetRow = target && target.closest ? target.closest('.layer-row') : null;
      for (const other of container.querySelectorAll('.layer-row.is-drop')) other.classList.remove('is-drop');
      if (targetRow && targetRow !== drag.row) {
        targetRow.classList.add('is-drop');
        drag.targetRow = targetRow;
      } else {
        drag.targetRow = null;
      }
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
    });

    const finish = () => {
      if (!drag || drag.id !== layer.id) return;
      const current = drag;
      drag = null;
      if (!current.moved) return;
      lastDragAt = Date.now();
      current.row.classList.remove('is-dragging');
      for (const other of container.querySelectorAll('.layer-row.is-drop')) other.classList.remove('is-drop');
      if (!current.targetRow) return;
      const targetId = current.targetRow.dataset.id;
      if (!targetId || targetId === current.id) return;
      const rect = current.targetRow.getBoundingClientRect();
      const page = store.activePage();
      const targetLayer = Model.findLayer(page, targetId);
      const ratio = (current.lastY - rect.top) / rect.height;
      let position;
      if (targetLayer && GROUPISH.includes(targetLayer.type) && ratio > 0.3 && ratio < 0.7) {
        position = 'into';
      } else {
        position = ratio < 0.5 ? 'after' : 'before';
      }
      store.moveLayerInTree(current.id, targetId, position);
    };

    row.addEventListener('pointerup', finish);
    row.addEventListener('pointercancel', () => {
      if (drag && drag.row) drag.row.classList.remove('is-dragging');
      drag = null;
    });
  }

  build();
  return { refresh };
}

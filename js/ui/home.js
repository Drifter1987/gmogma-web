/**
 * Home: the Recents screen. Grid and list layouts, live thumbnails, search
 * across names and layer text, and the Recents / Starred / Trash views.
 */
import {
  el,
  icon,
  iconButton,
  toast,
  contextMenu,
  confirmDialog,
  promptDialog,
  openSheet,
  onLongPress,
} from './dom.js';
import * as store from '../state/store.js';
import { renderThumbnail } from '../core/render.js';
import { formatAgo, pluralize } from '../core/utils.js';
import { openSettingsSheet, openShortcutsSheet } from './dialogs.js';

const TABS = [
  { value: 'recents', label: 'Recents' },
  { value: 'starred', label: 'Starred' },
  { value: 'trash', label: 'Trash' },
];

export function mountHome(root) {
  const container = el('div', { class: 'home' });
  root.append(container);

  let listNode = null;
  let countNode = null;
  let searchInput = null;
  let trashButton = null;
  const tabButtons = new Map();
  let lastMenuAt = 0;

  const unsubscribe = store.subscribe((reason) => {
    if (reason === 'files' || reason === 'home') {
      renderList();
      syncTabs();
    } else if (reason === 'settings') {
      build();
    }
  });

  function syncTabs() {
    for (const [value, button] of tabButtons) {
      button.classList.toggle('is-active', store.state.ui.tab === value);
    }
  }

  /** The Empty Trash button belongs to the Trash view, and only while it has files. */
  function syncTrashButton() {
    if (!trashButton) return;
    const showing = store.state.ui.tab === 'trash' && store.state.files.some((file) => file.trashed);
    trashButton.style.display = showing ? '' : 'none';
  }

  async function emptyTrashNow() {
    const count = store.state.files.filter((file) => file.trashed).length;
    if (!count) return;
    const ok = await confirmDialog({
      title: 'Empty the Trash?',
      message: `${pluralize(count, 'file')} will be deleted for good. This can’t be undone.`,
      confirmLabel: 'Empty Trash',
      danger: true,
    });
    if (!ok) return;
    const removed = store.emptyTrash();
    toast(`Deleted ${pluralize(removed, 'file')} for good`);
  }

  function build() {
    container.innerHTML = '';
    tabButtons.clear();

    const settingsButton = iconButton('gear', {
      title: 'Settings',
      onClick: () => openSettingsSheet(),
    });
    const moreButton = iconButton('more', {
      title: 'More',
      onClick: (event) => homeMenu(event),
    });

    const head = el('header', { class: 'home-head' }, [
      el('div', { class: 'brand' }, [
        el('span', { class: 'brand-mark' }),
        el('h1', { class: 'brand-name', text: 'gmogma' }),
      ]),
      el('div', { class: 'head-actions' }, [settingsButton, moreButton]),
    ]);

    const tabs = el('nav', { class: 'tabs' });
    for (const tab of TABS) {
      const button = el('button', {
        class: `tab ${store.state.ui.tab === tab.value ? 'is-active' : ''}`,
        type: 'button',
        text: tab.label,
        onclick: () => {
          store.setHomeUi({ query: '', tab: tab.value });
          if (searchInput) searchInput.value = '';
        },
      });
      tabButtons.set(tab.value, button);
      tabs.append(button);
    }

    searchInput = el('input', {
      class: 'search-input',
      type: 'search',
      placeholder: 'Search designs and text',
      value: store.state.ui.query || '',
      'aria-label': 'Search designs',
    });
    searchInput.addEventListener('input', () => store.setHomeUi({ query: searchInput.value }));

    const layoutButton = iconButton(store.state.ui.layout === 'list' ? 'grid' : 'list', {
      title: store.state.ui.layout === 'list' ? 'Grid view' : 'List view',
      onClick: () => {
        store.setHomeUi({ layout: store.state.ui.layout === 'list' ? 'grid' : 'list' });
        build();
      },
    });
    const sortButton = iconButton('sliders', {
      title: 'Sort',
      onClick: (event) => sortMenu(event),
    });

    trashButton = el('button', {
      class: 'btn danger',
      type: 'button',
      text: 'Empty Trash',
      onclick: emptyTrashNow,
    });

    const toolbar = el('div', { class: 'home-toolbar' }, [
      el('div', { class: 'toolbar-row' }, [
        tabs,
        el('div', { class: 'toolbar-right' }, [sortButton, layoutButton]),
      ]),
      el('div', { class: 'search-wrap' }, [icon('search', 16), searchInput]),
      el('div', { class: 'toolbar-row' }, [(countNode = el('p', { class: 'result-count' })), trashButton]),
    ]);

    listNode = el('main', { class: `file-list layout-${store.state.ui.layout}` });

    const fab = el(
      'button',
      { class: 'fab', type: 'button', 'aria-label': 'New file', onclick: showCreateMenu },
      [icon('plus', 24)],
    );

    container.append(el('div', { class: 'home-inner' }, [head, toolbar, listNode]), fab);
    renderList();
  }

  function renderList() {
    if (!listNode) return;
    syncTrashButton();
    listNode.className = `file-list layout-${store.state.ui.layout}`;
    listNode.innerHTML = '';
    const query = (store.state.ui.query || '').trim();
    const files = store.sortFiles(store.fileSearchResults());

    if (countNode) {
      const tab = store.state.ui.tab;
      if (query) countNode.textContent = `${pluralize(files.length, 'result')} for “${query}”`;
      else if (tab === 'trash') countNode.textContent = files.length ? `${pluralize(files.length, 'trashed file')}` : '';
      else countNode.textContent = files.length ? `${pluralize(files.length, 'file')}` : '';
    }

    if (!files.length) {
      listNode.append(emptyState(query));
      return;
    }

    for (const file of files) {
      listNode.append(store.state.ui.layout === 'list' ? fileRow(file) : fileCard(file));
    }
  }

  function emptyState(query) {
    const tab = store.state.ui.tab;
    let title = 'Nothing here yet';
    let message = 'Create a design to get started.';
    if (query) {
      title = 'No matches';
      message = `Nothing matches “${query}”.`;
    } else if (tab === 'trash') {
      title = 'Trash is empty';
      message = 'Deleted files land here first.';
    } else if (tab === 'starred') {
      title = 'No starred files';
      message = 'Long-press a file to star it.';
    }
    return el('div', { class: 'empty' }, [
      el('div', { class: 'empty-mark' }, [icon(tab === 'trash' ? 'trash' : 'folder', 30)]),
      el('h3', { text: title }),
      el('p', { text: message }),
      tab === 'recents' && !query
        ? el('button', { class: 'btn primary', type: 'button', text: 'New design', onclick: showCreateMenu })
        : null,
    ]);
  }

  function thumbCanvas(file) {
    const canvas = el('canvas', { class: 'thumb-canvas' });
    requestAnimationFrame(() => {
      try {
        renderThumbnail(file, canvas);
      } catch (err) {
        /* a broken thumbnail must never break Home */
      }
    });
    return canvas;
  }

  function fileCard(file) {
    const isBoard = file.type === 'board';
    const card = el('article', { class: 'file-card', tabindex: '0', dataset: { id: file.id } }, [
      el('div', { class: 'thumb' }, [
        thumbCanvas(file),
        isBoard ? el('span', { class: 'badge amber', text: 'Board' }) : null,
        file.starred ? el('span', { class: 'star-mark' }, [icon('star', 12)]) : null,
      ]),
      el('div', { class: 'file-meta' }, [
        el('div', { class: 'file-name', text: file.name }),
        el('div', { class: 'file-sub', text: `Edited ${formatAgo(file.updatedAt)}` }),
      ]),
    ]);
    card.addEventListener('click', () => {
      if (Date.now() - lastMenuAt < 800) return;
      store.openFile(file.id);
    });
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        store.openFile(file.id);
      }
    });
    onLongPress(card, (position) => {
      lastMenuAt = Date.now();
      fileMenu(file, position);
    });
    return card;
  }

  function fileRow(file) {
    const row = el('article', { class: 'file-row', tabindex: '0', dataset: { id: file.id } }, [
      el('div', { class: 'row-thumb' }, [thumbCanvas(file)]),
      el('div', { class: 'row-meta' }, [
        el('div', {
          class: 'row-name',
          text: file.name,
          title: file.name,
        }),
        el('div', { class: 'file-sub', text: `Edited ${formatAgo(file.updatedAt)} · ${pluralize(file.pages.length, 'page')}` }),
      ]),
      file.starred ? el('span', { class: 'star-mark' }, [icon('star', 12)]) : null,
      el('span', { class: 'chev' }, [icon('chevronRight', 16)]),
    ]);
    row.addEventListener('click', () => {
      if (Date.now() - lastMenuAt < 800) return;
      store.openFile(file.id);
    });
    onLongPress(row, (position) => {
      lastMenuAt = Date.now();
      fileMenu(file, position);
    });
    return row;
  }

  function fileMenu(file, position) {
    if (file.trashed) {
      contextMenu(
        [
          { label: 'Restore', icon: 'undo', onSelect: () => store.restoreFile(file.id) },
          { separator: true },
          {
            label: 'Delete permanently',
            icon: 'trash',
            danger: true,
            onSelect: async () => {
              const ok = await confirmDialog({
                title: 'Delete permanently?',
                message: `“${file.name}” will be removed for good. This cannot be undone.`,
                confirmLabel: 'Delete',
                danger: true,
              });
              if (ok) store.deleteFileForever(file.id);
            },
          },
        ],
        position,
      );
      return;
    }

    contextMenu(
      [
        { label: 'Open', icon: 'cursor', onSelect: () => store.openFile(file.id) },
        {
          label: 'Rename',
          icon: 'pencil',
          onSelect: async () => {
            const name = await promptDialog({ title: 'Rename file', label: 'Name', value: file.name });
            if (name) store.renameFile(file.id, name);
          },
        },
        { label: 'Duplicate', icon: 'copy', onSelect: () => store.duplicateFile(file.id) },
        { label: file.starred ? 'Remove star' : 'Star', icon: 'star', onSelect: () => store.toggleStar(file.id) },
        { separator: true },
        { label: 'Move to Trash', icon: 'trash', danger: true, onSelect: () => store.trashFile(file.id) },
      ],
      position,
    );
  }

  function sortMenu(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const apply = (sort) => () => store.setHomeUi({ sort });
    contextMenu(
      [
        { label: 'Last edited', icon: 'clock', onSelect: apply('edited') },
        { label: 'Name', icon: 'text', onSelect: apply('name') },
        { label: 'Date created', icon: 'plus', onSelect: apply('created') },
      ],
      { x: rect.left, y: rect.bottom + 6 },
    );
  }

  function homeMenu(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const items = [
      { label: 'Settings', icon: 'gear', onSelect: () => openSettingsSheet() },
      { label: 'Keyboard shortcuts', icon: 'keyboard', onSelect: () => openShortcutsSheet() },
    ];
    if (store.state.files.some((file) => file.trashed)) {
      items.push({ separator: true });
      items.push({
        label: 'Empty trash',
        icon: 'trash',
        danger: true,
        onSelect: async () => {
          const ok = await confirmDialog({
            title: 'Empty trash?',
            message: 'Every trashed file will be deleted permanently.',
            confirmLabel: 'Empty trash',
            danger: true,
          });
          if (ok) {
            store.emptyTrash();
            toast('Trash emptied');
          }
        },
      });
    }
    contextMenu(items, { x: rect.left, y: rect.bottom + 6 });
  }

  function showCreateMenu() {
    const tile = (title, subtitle, glyph, onPick) =>
      el('button', { class: 'create-tile', type: 'button', onclick: onPick }, [
        el('span', { class: 'create-glyph' }, [icon(glyph, 22)]),
        el('span', { class: 'create-text' }, [
          el('strong', { text: title }),
          el('span', { text: subtitle }),
        ]),
      ]);

    const body = el('div', { class: 'create-grid' }, [
      tile('Design', 'Frames, shapes, text and gradients', 'frame', () => {
        sheet.close();
        store.createFile({ type: 'design' });
      }),
      tile('Board', 'Sticky notes, drawing and connectors', 'sticky', () => {
        sheet.close();
        store.createFile({ type: 'board' });
      }),
    ]);

    const sheet = openSheet({ title: 'New file', body, size: 'sm' });
  }

  build();

  return {
    destroy() {
      unsubscribe();
      container.remove();
    },
  };
}

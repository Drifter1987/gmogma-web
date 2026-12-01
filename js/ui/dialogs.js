/**
 * Sheets: settings, keyboard shortcuts, version history, layer search and
 * comment threads.
 */
import {
  el,
  icon,
  iconButton,
  openSheet,
  toast,
  promptDialog,
  confirmDialog,
  numberField,
} from './dom.js';
import * as store from '../state/store.js';
import * as Model from '../core/model.js';
import { renderVersionPreview } from '../core/render.js';
import { exportSelectionBlob, shareFiles } from '../core/export.js';
import { formatDate, formatAgo, formatBytes } from '../core/utils.js';
import { storageEstimate, fileFootprint } from '../state/persistence.js';

/* ------------------------------------------------------------------ settings */

export function openSettingsSheet() {
  const settings = store.state.settings;

  const numRow = (label, key, min, max) => {
    const field = numberField({
      label,
      value: settings[key],
      min,
      max,
      onInput: (value) => store.updateSettings({ [key]: Math.round(value) }),
      onCommit: () => {},
    });
    field.dataset.key = `setting-${key}`;
    return field;
  };

  const colorRow = () => {
    const input = el('input', {
      type: 'color',
      class: 'color-input',
      value: settings.canvasBackground,
    });
    input.addEventListener('input', () => store.updateSettings({ canvasBackground: input.value }));
    return el('div', { class: 'color-field' }, [input, el('span', { class: 'color-hex', text: settings.canvasBackground.toUpperCase() })]);
  };

  const toggleRow = (label, key) => {
    const button = el('button', {
      class: `switch ${settings[key] ? 'on' : ''}`,
      type: 'button',
      role: 'switch',
      'aria-checked': String(!!settings[key]),
    }, [el('span', { class: 'switch-knob' })]);
    button.addEventListener('click', () => {
      const next = !button.classList.contains('on');
      button.classList.toggle('on', next);
      store.updateSettings({ [key]: next });
    });
    return el('div', { class: 'insp-row between' }, [el('span', { class: 'insp-label', text: label }), button]);
  };

  const segRow = (key, items) => {
    const wrap = el('div', { class: 'seg' });
    for (const item of items) {
      wrap.append(
        el('button', {
          class: `seg-btn ${settings[key] === item.value ? 'is-active' : ''}`,
          type: 'button',
          text: item.label,
          onclick: () => {
            store.updateSettings({ [key]: item.value });
            for (const button of wrap.children) button.classList.remove('is-active');
            wrap.children[items.indexOf(item)].classList.add('is-active');
          },
        }),
      );
    }
    return wrap;
  };

  const paletteList = el('div', { class: 'stack' });
  const palettePicker = el('input', { type: 'color', class: 'color-input', value: '#7b61ff' });

  function renderPalette() {
    paletteList.innerHTML = '';
    const entries = store.state.settings.palette || [];
    if (!entries.length) {
      paletteList.append(
        el('p', { class: 'insp-note', text: 'Saved colours appear in the properties sheet of every file.' }),
      );
    }
    for (const entry of entries) {
      paletteList.append(
        el('div', { class: 'insp-row between' }, [
          el('div', { class: 'style-chip' }, [
            el('span', { class: 'style-dot', style: { background: entry.color } }),
            el('span', { text: entry.name }),
          ]),
          el('div', { class: 'insp-iconrow' }, [
            iconButton('pencil', {
              title: `Rename ${entry.name}`,
              size: 15,
              onClick: async () => {
                const name = await promptDialog({
                  title: 'Rename colour',
                  label: 'Name',
                  value: entry.name,
                });
                if (!name) return;
                store.renamePaletteColor(entry.id, name);
                renderPalette();
              },
            }),
            iconButton('trash', {
              title: `Remove ${entry.name}`,
              size: 15,
              onClick: () => {
                store.removePaletteColor(entry.id);
                renderPalette();
              },
            }),
          ]),
        ]),
      );
    }
  }
  renderPalette();

  const addPaletteColour = () => {
    store.addPaletteColor(palettePicker.value);
    renderPalette();
    toast('Saved to the palette');
  };

  const storageRow = el('p', { class: 'insp-note', text: 'Measuring…' });

  function refreshStorage() {
    const files = store.state.files.length;
    const footprint = store.state.files.reduce((sum, file) => sum + fileFootprint(file), 0);
    const summary = `${files} file${files === 1 ? '' : 's'} · ${formatBytes(footprint)} of designs`;
    storageRow.textContent = summary;
    storageEstimate().then(({ usage, quota }) => {
      if (!usage && !quota) return;
      storageRow.textContent = `${summary}${usage ? ` · ${formatBytes(usage)} used on this device` : ''}${
        quota ? ` of ${formatBytes(quota)} available` : ''
      }`;
    });
  }
  refreshStorage();

  // Emptying the Trash drops the figure while the sheet stays open.
  const unsubscribeStorage = store.subscribe((reason) => {
    if (reason === 'files') refreshStorage();
  });

  const body = el('div', { class: 'stack' }, [
    el('section', { class: 'insp' }, [
      el('header', { class: 'insp-head' }, [el('h3', { text: 'New files' })]),
      el('div', { class: 'insp-body' }, [
        el('div', { class: 'insp-row' }, [numRow('Canvas width', 'canvasWidth', 40, 4096), numRow('Canvas height', 'canvasHeight', 40, 4096)]),
        el('div', { class: 'insp-row between' }, [el('span', { class: 'insp-label', text: 'Canvas background' }), colorRow()]),
      ]),
    ]),
    el('section', { class: 'insp' }, [
      el('header', { class: 'insp-head' }, [el('h3', { text: 'Canvas' })]),
      el('div', { class: 'insp-body' }, [
        toggleRow('Show pixel grid when zoomed in', 'showGrid'),
        toggleRow('Show rulers', 'showRulers'),
      ]),
    ]),
    el('section', { class: 'insp' }, [
      el('header', { class: 'insp-head' }, [el('h3', { text: 'Snapping' })]),
      el('div', { class: 'insp-body' }, [
        toggleRow('Snap to layers and frames', 'snapLayers'),
        toggleRow('Snap to guides', 'snapGuides'),
        toggleRow('Snap to pixel grid', 'snapPixel'),
      ]),
    ]),
    el('section', { class: 'insp' }, [
      el('header', { class: 'insp-head' }, [el('h3', { text: 'Home' })]),
      el('div', { class: 'insp-body' }, [
        el('div', { class: 'insp-row between' }, [
          el('span', { class: 'insp-label', text: 'Default view' }),
          segRow('homeView', [
            { label: 'Recents', value: 'recents' },
            { label: 'Starred', value: 'starred' },
          ]),
        ]),
        el('div', { class: 'insp-row between' }, [
          el('span', { class: 'insp-label', text: 'Sort by' }),
          segRow('homeSort', [
            { label: 'Edited', value: 'edited' },
            { label: 'Name', value: 'name' },
            { label: 'Created', value: 'created' },
          ]),
        ]),
        el('div', { class: 'insp-row between' }, [
          el('span', { class: 'insp-label', text: 'Layout' }),
          segRow('homeLayout', [
            { label: 'Grid', value: 'grid' },
            { label: 'List', value: 'list' },
          ]),
        ]),
      ]),
    ]),
    el('section', { class: 'insp' }, [
      el('header', { class: 'insp-head' }, [el('h3', { text: 'Palette' })]),
      el('div', { class: 'insp-body' }, [
        paletteList,
        el('div', { class: 'insp-row between' }, [
          el('span', { class: 'insp-label', text: 'Add colour' }),
          palettePicker,
        ]),
        el('button', {
          class: 'btn subtle wide',
          type: 'button',
          text: 'Add to palette',
          onclick: addPaletteColour,
        }),
      ]),
    ]),
    el('section', { class: 'insp' }, [
      el('header', { class: 'insp-head' }, [el('h3', { text: 'Storage' })]),
      el('div', { class: 'insp-body' }, [storageRow]),
    ]),
    el('p', { class: 'insp-note center', text: 'gmogma web · version 1.0' }),
  ]);

  return openSheet({ title: 'Settings', body, size: 'md', onClose: () => unsubscribeStorage() });
}

/* ------------------------------------------------------------- batch export */

export function openBatchExportSheet() {
  const file = store.activeFile();
  const page = store.activePage();
  if (!file || !page) return null;

  const items = [];
  const collect = (layers) => {
    for (const layer of layers || []) {
      if (!layer.visible) continue;
      items.push(layer);
      if (layer.children && layer.children.length) collect(layer.children);
    }
  };
  collect(page.layers);
  if (!items.length) {
    toast('Nothing to export yet');
    return null;
  }

  const saved = file.batchExport || {};
  const defaults = file.exportSettings || {};
  let scale = saved.scale || defaults.scale || 2;
  let format = saved.format || defaults.format || 'png';
  const chosen = new Set(
    saved.ids && saved.ids.length
      ? saved.ids.filter((id) => items.some((item) => item.id === id))
      : items.filter((item) => item.type === 'frame').map((item) => item.id),
  );

  const list = el('div', { class: 'batch-list' });
  const summary = el('p', { class: 'insp-note center' });
  const exportBtn = el('button', { class: 'btn primary wide', type: 'button', onclick: () => run() });

  function updateFooter() {
    const count = chosen.size;
    exportBtn.textContent = count === 1 ? 'Export 1 layer' : `Export ${count} layers`;
    exportBtn.disabled = !count;
    summary.textContent = `${format.toUpperCase()} · ${scale}×`;
  }

  function renderList() {
    list.innerHTML = '';
    for (const item of items) {
      const on = chosen.has(item.id);
      list.append(
        el('button', {
          class: `batch-row ${on ? 'is-on' : ''}`,
          type: 'button',
          'aria-pressed': String(on),
          onclick: () => {
            if (on) chosen.delete(item.id);
            else chosen.add(item.id);
            renderList();
            updateFooter();
          },
        }, [
          el('span', { class: 'batch-check' }, on ? [icon('check', 12)] : []),
          el('span', { class: 'batch-text' }, [
            el('span', { class: 'batch-name', text: item.name }),
            el('span', { class: 'batch-size', text: `${Math.round(item.w)} × ${Math.round(item.h)}` }),
          ]),
        ]),
      );
    }
  }

  async function run() {
    const picked = items.filter((item) => chosen.has(item.id));
    if (!picked.length) return;
    toast(`Exporting ${picked.length}…`);

    const files = [];
    for (const item of picked) {
      const result = await exportSelectionBlob(store.activeFile(), page, [item], { scale, format });
      if (result) files.push(new File([result.blob], result.name, { type: result.blob.type }));
    }
    if (!files.length) {
      toast('Nothing to export');
      return;
    }

    await shareFiles(files);
    store.updateBatchExport({ ids: [...chosen], scale, format });
    const total = files.reduce((sum, entry) => sum + entry.size, 0);
    toast(`Exported ${files.length} ${files.length === 1 ? 'layer' : 'layers'} · ${formatBytes(total)}`);
  }

  const segRow = (labelText, values, current, onPick, text) => el('div', { class: 'insp-row between' }, [
    el('span', { class: 'insp-label', text: labelText }),
    el('div', { class: 'seg' }, values.map((value) =>
      el('button', {
        class: `seg-btn ${current === value ? 'is-active' : ''}`,
        type: 'button',
        text: text(value),
        onclick: (event) => {
          onPick(value);
          for (const node of event.currentTarget.parentElement.children) node.classList.remove('is-active');
          event.currentTarget.classList.add('is-active');
          updateFooter();
        },
      }),
    )),
  ]);

  const body = el('div', { class: 'stack' }, [
    segRow('Scale', [1, 2, 3], scale, (value) => { scale = value; }, (value) => `${value}×`),
    segRow('Format', ['png', 'jpeg', 'pdf'], format, (value) => { format = value; }, (value) => value.toUpperCase()),
    list,
    exportBtn,
    summary,
  ]);

  renderList();
  updateFooter();
  return openSheet({ title: 'Export layers', body, size: 'md' });
}

/* ----------------------------------------------------------------- shortcuts */

const SHORTCUTS = [
  ['Undo', '⌘Z'],
  ['Redo', '⇧⌘Z'],
  ['Copy', '⌘C'],
  ['Cut', '⌘X'],
  ['Paste', '⌘V'],
  ['Duplicate', '⌘D'],
  ['Delete', '⌫'],
  ['Select all', '⌘A'],
  ['Group', '⌘G'],
  ['Ungroup', '⇧⌘G'],
  ['Bring forward', '⌘]'],
  ['Send backward', '⌘['],
  ['Bring to front', '⇧⌘]'],
  ['Send to back', '⇧⌘['],
  ['Nudge', '↑ ↓ ← →'],
  ['Nudge ×10', '⇧ + arrows'],
  ['Pan canvas', 'Space + drag'],
  ['Zoom', '+ / −'],
  ['Fit to screen', '0'],
  ['Edit text', 'Enter'],
  ['Deselect', 'Esc'],
];

const TOOL_KEYS = [
  ['Move', 'V'],
  ['Frame', 'F'],
  ['Rectangle', 'R'],
  ['Ellipse', 'O'],
  ['Text', 'T'],
  ['Line', 'L'],
  ['Sticky note', 'S'],
  ['Pen', 'P'],
  ['Comment', 'C'],
];

export function openShortcutsSheet() {
  const table = el('div', { class: 'shortcut-list' });
  for (const [label, keys] of SHORTCUTS) {
    table.append(el('div', { class: 'shortcut-row' }, [el('span', { text: label }), el('kbd', { text: keys })]));
  }
  const tools = el('div', { class: 'shortcut-list' });
  for (const [label, keys] of TOOL_KEYS) {
    tools.append(el('div', { class: 'shortcut-row' }, [el('span', { text: label }), el('kbd', { text: keys })]));
  }
  const body = el('div', { class: 'stack' }, [
    el('h3', { class: 'sheet-section', text: 'Editing' }),
    table,
    el('h3', { class: 'sheet-section', text: 'Tools' }),
    tools,
  ]);
  return openSheet({ title: 'Keyboard shortcuts', body, size: 'md' });
}

/* ------------------------------------------------------------------- versions */

export function openVersionHistorySheet() {
  const file = store.activeFile();
  if (!file) return null;
  let sheet = null;

  const list = el('div', { class: 'version-list' });

  const renderList = () => {
    list.innerHTML = '';
    const versions = file.versions || [];
    if (!versions.length) {
      list.append(el('p', { class: 'panel-empty', text: 'No versions yet. Versions are recorded as you edit.' }));
      return;
    }
    for (const version of versions) {
      const preview = el('canvas', { class: 'version-preview' });
      const item = el('div', { class: 'version-row' }, [
        el('div', { class: 'version-thumb' }, [preview]),
        el('div', { class: 'version-meta' }, [
          el('strong', { text: version.label }),
          el('span', { text: formatDate(version.ts) }),
        ]),
        iconButton('undo', {
          title: 'Restore this version',
          size: 16,
          onClick: async () => {
            const ok = await confirmDialog({
              title: 'Restore version?',
              message: 'The current state is saved as a new version first, so nothing is lost.',
              confirmLabel: 'Restore',
            });
            if (!ok) return;
            store.restoreVersion(version.id);
            toast('Version restored');
            renderList();
          },
        }),
        iconButton('trash', {
          title: 'Delete version',
          size: 16,
          onClick: () => {
            store.deleteVersion(version.id);
            renderList();
          },
        }),
      ]);
      list.append(item);
      requestAnimationFrame(() => {
        try {
          renderVersionPreview(version.data, preview);
        } catch (err) {
          /* preview is best-effort */
        }
      });
    }
  };

  renderList();

  const body = el('div', { class: 'stack' }, [
    el('button', {
      class: 'btn primary wide',
      type: 'button',
      text: 'Save version…',
      onclick: async () => {
        const name = await promptDialog({ title: 'Save version', label: 'Name', value: 'Before the redesign' });
        if (!name) return;
        store.saveNamedVersion(name);
        toast('Version saved');
        renderList();
      },
    }),
    list,
    el('p', { class: 'insp-note', text: 'The last 30 versions of this file are kept.' }),
  ]);

  sheet = openSheet({ title: 'Version history', body, size: 'md' });
  return sheet;
}

/* ----------------------------------------------------------------------- find */

export function openFindSheet(options = {}) {
  const file = store.activeFile();
  if (!file) return null;

  const results = el('div', { class: 'find-results' });
  const input = el('input', {
    class: 'search-input',
    type: 'search',
    placeholder: 'Find layers, text or types',
    'aria-label': 'Find layers',
  });

  const search = () => {
    const query = input.value.trim().toLowerCase();
    results.innerHTML = '';
    if (!query) {
      results.append(el('p', { class: 'panel-empty', text: 'Type to search every layer on every page.' }));
      return;
    }
    const matches = [];
    for (const page of file.pages) {
      Model.walk(page.layers, (layer) => {
        const haystack = `${layer.name} ${layer.type} ${layer.text ? layer.text.content : ''}`.toLowerCase();
        if (haystack.includes(query)) matches.push({ layer, page });
      });
    }
    if (!matches.length) {
      results.append(el('p', { class: 'panel-empty', text: 'No layers match.' }));
      return;
    }
    for (const match of matches.slice(0, 60)) {
      const row = el('button', { class: 'find-row', type: 'button' }, [
        el('span', { class: 'layer-glyph', text: Model.TYPE_GLYPH[match.layer.type] || '▭' }),
        el('span', { class: 'find-name', text: match.layer.name }),
        el('span', { class: 'find-page', text: match.page.name }),
      ]);
      row.addEventListener('click', () => {
        if (match.page.id !== store.state.pageId) store.setPage(match.page.id);
        store.select([match.layer.id]);
        if (options.onJump) options.onJump(match.layer.id);
      });
      results.append(row);
    }
  };

  input.addEventListener('input', search);
  search();

  const body = el('div', { class: 'stack' }, [input, results]);
  const sheet = openSheet({ title: 'Find', body, size: 'md' });
  setTimeout(() => input.focus(), 80);
  return sheet;
}

/* ------------------------------------------------------------------- comments */

export function openCommentThread(commentId, options = {}) {
  const file = store.activeFile();
  if (!file) return null;
  const comment = (file.comments || []).find((entry) => entry.id === commentId);
  if (!comment) return null;

  const list = el('div', { class: 'thread-list' });

  const renderMessages = () => {
    list.innerHTML = '';
    for (const message of comment.messages) {
      if (!message.text) continue;
      list.append(
        el('div', { class: 'thread-message' }, [
          el('div', { class: 'avatar', text: (message.author || 'Y').slice(0, 1).toUpperCase() }),
          el('div', { class: 'thread-body' }, [
            el('div', { class: 'thread-head' }, [
              el('strong', { text: message.author || 'You' }),
              el('span', { text: formatAgo(message.ts) }),
            ]),
            el('p', { text: message.text }),
          ]),
        ]),
      );
    }
  };

  renderMessages();

  const input = el('input', {
    class: 'field',
    type: 'text',
    placeholder: options.fresh ? 'Write the first message' : 'Reply…',
  });

  const send = () => {
    const text = input.value.trim();
    if (!text) return;
    const emptyFirst = comment.messages.length === 1 && !comment.messages[0].text;
    if (emptyFirst) {
      comment.messages[0].text = text;
      comment.messages[0].ts = Date.now();
      store.persistNow();
    } else {
      store.replyToComment(comment.id, text);
    }
    input.value = '';
    renderMessages();
  };

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') send();
    event.stopPropagation();
  });

  const body = el('div', { class: 'stack' }, [
    list,
    el('div', { class: 'thread-compose' }, [input, el('button', { class: 'btn primary', type: 'button', text: 'Send', onclick: send })]),
    el('div', { class: 'insp-row between' }, [
      el('button', {
        class: 'btn ghost',
        type: 'button',
        text: comment.resolved ? 'Reopen' : 'Resolve',
        onclick: () => {
          store.toggleCommentResolved(comment.id);
          toast(comment.resolved ? 'Thread resolved' : 'Thread reopened');
          sheet.close();
        },
      }),
      el('button', {
        class: 'btn danger ghost',
        type: 'button',
        text: 'Delete',
        onclick: () => {
          store.deleteComment(comment.id);
          sheet.close();
        },
      }),
    ]),
  ]);

  const sheet = openSheet({
    title: comment.resolved ? 'Resolved comment' : 'Comment',
    subtitle: formatDate(comment.messages[0] ? comment.messages[0].ts : Date.now()),
    body,
    size: 'sm',
    onClose: () => store.setActiveComment(null),
  });
  setTimeout(() => input.focus(), 90);
  return sheet;
}

export function openCommentsSheet(onJump) {
  const file = store.activeFile();
  if (!file) return null;
  const list = el('div', { class: 'thread-list' });
  const comments = file.comments || [];

  if (!comments.length) {
    list.append(el('p', { class: 'panel-empty', text: 'No comments yet. Use the comment tool on the canvas.' }));
  }

  comments.forEach((comment, index) => {
    const latest = comment.messages[comment.messages.length - 1];
    const row = el('button', { class: 'comment-row', type: 'button' }, [
      el('span', { class: `comment-number ${comment.resolved ? 'is-resolved' : ''}`, text: String(index + 1) }),
      el('span', { class: 'comment-text' }, [
        el('strong', { text: latest && latest.text ? latest.text : 'Empty thread' }),
        el('span', { text: `${comment.messages.filter((m) => m.text).length} message${comment.messages.length === 1 ? '' : 's'}${comment.resolved ? ' · resolved' : ''}` }),
      ]),
    ]);
    row.addEventListener('click', () => {
      store.setActiveComment(comment.id);
      if (onJump) onJump(comment.x, comment.y);
      openCommentThread(comment.id);
    });
    list.append(row);
  });

  return openSheet({
    title: 'Comments',
    subtitle: `${comments.length} thread${comments.length === 1 ? '' : 's'}`,
    body: list,
    size: 'md',
  });
}

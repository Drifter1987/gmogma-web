/**
 * DOM helpers: a tiny element builder, an icon set, and the overlays the app
 * uses (sheet, toast, context menu, dialogs).
 */

export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key in node && key !== 'list' && key !== 'type') {
      node[key] = value;
    } else node.setAttribute(key, value);
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  chevronRight: '<path d="M9 6l6 6-6 6"/>',
  chevronDown: '<path d="M6 9l6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 6.5"/>',
  gear:
    '<circle cx="12" cy="12" r="3.1"/><path d="M19.2 14.6a1.6 1.6 0 0 0 .3 1.8l.1.1a1.9 1.9 0 1 1-2.7 2.7l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5v.2a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a1.9 1.9 0 1 1-2.7-2.7l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3.4a1.9 1.9 0 1 1 0-3.8h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a1.9 1.9 0 1 1 2.7-2.7l.1.1a1.6 1.6 0 0 0 1.8.3H9.3a1.6 1.6 0 0 0 1-1.5V3.4a1.9 1.9 0 1 1 3.8 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a1.9 1.9 0 1 1 2.7 2.7l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1h.2a1.9 1.9 0 1 1 0 3.8h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  grid:
    '<rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/>',
  list: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  star: '<path d="M12 4l2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.6-.8z"/>',
  trash: '<path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13"/>',
  pencil: '<path d="M4 20h4L18 10l-4-4L4 16z"/><path d="M14 6l4 4"/>',
  copy:
    '<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M6 15H5.5A1.5 1.5 0 0 1 4 13.5V5.5A1.5 1.5 0 0 1 5.5 4h8A1.5 1.5 0 0 1 15 5.5V6"/>',
  undo: '<path d="M8 7H4V3"/><path d="M4.7 7.7A8 8 0 1 1 4 14"/>',
  redo: '<path d="M16 7h4V3"/><path d="M19.3 7.7A8 8 0 1 0 20 14"/>',
  layers: '<path d="M12 3l8 4.5-8 4.5L4 7.5z"/><path d="M4 12l8 4.5 8-4.5"/><path d="M4 16.5L12 21l8-4.5"/>',
  sliders:
    '<path d="M4 7h9M17 7h3M4 12h4M12 12h8M4 17h8M16 17h4"/><circle cx="15" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="14" cy="17" r="2"/>',
  play: '<path d="M7 4.5l12 7.5-12 7.5z"/>',
  more: '<circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff:
    '<path d="M4 4l16 16"/><path d="M9.9 5.9A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3.2 4M6.6 7.9A16.5 16.5 0 0 0 2.5 12S6 18.5 12 18.5c1.3 0 2.5-.3 3.6-.8"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  unlock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.6-1.6"/>',
  text: '<path d="M5 6h14M12 6v13M9 19h6"/>',
  frame: '<path d="M6 3v18M18 3v18M3 6h18M3 18h18"/>',
  rect: '<rect x="4" y="5" width="16" height="14" rx="2.5"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8" ry="7"/>',
  line: '<path d="M4 19L20 5"/>',
  arrow: '<path d="M4 19L19 5M12 5h7v7"/>',
  starShape: '<path d="M12 3.5l2.6 5.4 5.9.9-4.3 4.2 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.2 5.9-.9z"/>',
  polygon: '<path d="M12 3.5l7.4 4.3v8.4L12 20.5l-7.4-4.3V7.8z"/>',
  image:
    '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5"/>',
  sticky: '<path d="M5 5h9l5 5v9H5z"/><path d="M14 5v5h5"/>',
  comment: '<path d="M21 11.5a8 8 0 0 1-8 8H3.5l2.1-3.2A8 8 0 1 1 21 11.5z"/>',
  commentPlus:
    '<path d="M21 11.5a8 8 0 0 1-8 8H3.5l2.1-3.2A8 8 0 1 1 21 11.5z"/><path d="M12 8v7M8.5 11.5h7"/>',
  cursor: '<path d="M6 3l12 8-5.6 1.4L10 20z"/>',
  clock: '<circle cx="12" cy="12" r="8.2"/><path d="M12 7.5V12l3 2"/>',
  export: '<path d="M12 3v12M8 7l4-4 4 4M4 15v4.5h16V15"/>',
  link:
    '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7L11.5 6.7"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/>',
  alignLeft: '<path d="M4 4v16"/><rect x="7" y="6" width="10" height="4" rx="1"/><rect x="7" y="14" width="6" height="4" rx="1"/>',
  alignCenterH: '<path d="M12 4v16"/><rect x="5" y="6" width="14" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/>',
  alignRight: '<path d="M20 4v16"/><rect x="7" y="6" width="10" height="4" rx="1"/><rect x="11" y="14" width="6" height="4" rx="1"/>',
  alignTop: '<path d="M4 4h16"/><rect x="6" y="7" width="4" height="10" rx="1"/><rect x="14" y="7" width="4" height="6" rx="1"/>',
  alignCenterV: '<path d="M4 12h16"/><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="8" width="4" height="8" rx="1"/>',
  alignBottom: '<path d="M4 20h16"/><rect x="6" y="7" width="4" height="10" rx="1"/><rect x="14" y="11" width="4" height="6" rx="1"/>',
  distH: '<rect x="3" y="4" width="4" height="16" rx="1"/><rect x="10" y="4" width="4" height="16" rx="1"/><rect x="17" y="4" width="4" height="16" rx="1"/>',
  distV: '<rect x="4" y="3" width="16" height="4" rx="1"/><rect x="4" y="10" width="16" height="4" rx="1"/><rect x="4" y="17" width="16" height="4" rx="1"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>',
  flipH: '<path d="M12 3v18"/><path d="M9 7L3 12l6 5z"/><path d="M15 7l6 5-6 5z"/>',
  flipV: '<path d="M3 12h18"/><path d="M7 9l5-6 5 6z"/><path d="M7 15l5 6 5-6z"/>',
  eyedropper: '<path d="M18 3l3 3-9 9-3-3z"/><path d="M9 12l-5 5v3h3l5-5"/>',
  crop: '<path d="M6 3v13a1 1 0 0 0 1 1h13"/><path d="M3 6h13a1 1 0 0 1 1 1v13"/>',
  folder: '<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h3.7l1.8 2.2h6.5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5.5a2 2 0 0 1-2-2z"/>',
  tidy:
    '<rect x="3" y="3" width="5" height="5" rx="1"/><rect x="9.5" y="3" width="5" height="5" rx="1"/><rect x="16" y="3" width="5" height="5" rx="1"/><rect x="3" y="9.5" width="5" height="5" rx="1"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><rect x="16" y="9.5" width="5" height="5" rx="1"/><rect x="3" y="16" width="5" height="5" rx="1"/><rect x="9.5" y="16" width="5" height="5" rx="1"/><rect x="16" y="16" width="5" height="5" rx="1"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M7 14h10"/>',
  component:
    '<path d="M12 4l3.2 3.2L12 10.4 8.8 7.2z"/><path d="M12 13.6l3.2 3.2L12 20 8.8 16.8z"/><path d="M7.2 8.8L10.4 12l-3.2 3.2L4 12z"/><path d="M16.8 8.8L20 12l-3.2 3.2L13.6 12z"/>',
  ruler:
    '<path d="M3 15.5L15.5 3l5.5 5.5L8.5 21z"/><path d="M7 11.5l2 2M10 8.5l2 2M13 5.5l2 2"/>',
  versions: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4v5h5"/><path d="M12 8v4l2.5 1.6"/>',
  present: '<rect x="3" y="4" width="18" height="13" rx="2.5"/><path d="M9 21h6M12 17v4"/><path d="M10 8.5l5 2.5-5 2.5z"/>',
  find: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5M8 11h6"/>',
  pen: '<path d="M3 21l4.2-1L19 8.2 15.8 5 4 16.8z"/><path d="M14.5 6.3l3.2 3.2"/>',
  board: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 8h4M8 12h7"/>',
  square: '<rect x="5" y="5" width="14" height="14" rx="3"/>',
  circle: '<circle cx="12" cy="12" r="7.5"/>',
  textBox: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M8 10h8M8 14h5"/>',
};

export function icon(name, size = 18) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.style.width = `${size}px`;
  span.style.height = `${size}px`;
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
  // A filled variant for stars and play glyphs.
  if (name === 'star') span.querySelector('path').setAttribute('fill', 'currentColor');
  return span;
}

/* -------------------------------------------------------------------- toast */

let toastHost = null;

export function toast(message, options = {}) {
  if (!toastHost) {
    toastHost = el('div', { class: 'toast-host', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  const node = el('div', { class: `toast ${options.tone || ''}`, text: message });
  toastHost.append(node);
  setTimeout(() => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 280);
  }, options.duration || 2400);
  return node;
}

/* -------------------------------------------------------------------- sheet */

export function openSheet(options) {
  const { title, subtitle, body, actions = [], size = 'md', onClose: onCloseCb } = options;
  const overlay = el('div', { class: 'overlay' });
  const panel = el('div', {
    class: `sheet sheet-${size}`,
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': title,
  });
  let closed = false;
  const previousFocus = document.activeElement;

  const close = () => {
    if (closed) return;
    closed = true;
    overlay.classList.remove('in');
    setTimeout(() => overlay.remove(), 220);
    if (previousFocus && typeof previousFocus.focus === 'function') {
      previousFocus.focus({ preventScroll: true });
    }
    if (onCloseCb) onCloseCb();
  };

  const head = el('div', { class: 'sheet-head' }, [
    el('div', { class: 'sheet-titles' }, [
      el('h2', { text: title }),
      subtitle ? el('p', { class: 'sheet-sub', text: subtitle }) : null,
    ]),
    el('button', { class: 'ico', type: 'button', 'aria-label': 'Close', onclick: close }, [icon('close')]),
  ]);

  panel.append(head, el('div', { class: 'sheet-body' }, [body]));
  if (actions.length) panel.append(el('div', { class: 'sheet-actions' }, actions));
  overlay.append(panel);
  overlay.addEventListener('pointerdown', (event) => {
    if (event.target === overlay) close();
  });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && !closed) close();
    },
    { once: false },
  );
  overlay.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const items = [...panel.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter((node) => !node.disabled && node.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  document.body.append(overlay);
  requestAnimationFrame(() => {
    overlay.classList.add('in');
    const firstField = panel.querySelector('input, select, textarea');
    if (firstField && typeof firstField.focus === 'function') firstField.focus({ preventScroll: true });
  });
  return { close, panel };
}

/* ------------------------------------------------------------------ dialogs */

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const body = el('p', { class: 'dialog-text', text: message });
    const sheet = openSheet({
      title,
      body,
      size: 'sm',
      actions: [
        el('button', {
          class: 'btn ghost',
          type: 'button',
          text: 'Cancel',
          onclick: () => {
            sheet.close();
            resolve(false);
          },
        }),
        el('button', {
          class: `btn ${danger ? 'danger' : 'primary'}`,
          type: 'button',
          text: confirmLabel,
          onclick: () => {
            sheet.close();
            resolve(true);
          },
        }),
      ],
      onClose: () => resolve(false),
    });
  });
}

export function promptDialog({ title, label = '', value = '', placeholder = '', confirmLabel = 'Save' }) {
  return new Promise((resolve) => {
    const input = el('input', { class: 'field', value, placeholder, type: 'text' });
    const body = el('label', { class: 'field-row' }, [label ? el('span', { class: 'field-label', text: label }) : null, input]);
    const submit = () => {
      const result = input.value.trim();
      sheet.close();
      resolve(result || null);
    };
    const sheet = openSheet({
      title,
      body,
      size: 'sm',
      actions: [
        el('button', {
          class: 'btn ghost',
          type: 'button',
          text: 'Cancel',
          onclick: () => {
            sheet.close();
            resolve(null);
          },
        }),
        el('button', { class: 'btn primary', type: 'button', text: confirmLabel, onclick: submit }),
      ],
      onClose: () => resolve(null),
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') submit();
    });
    setTimeout(() => {
      input.focus();
      input.select();
    }, 60);
  });
}

/* ------------------------------------------------------------ context menu */

let openMenu = null;

export function closeContextMenu() {
  if (openMenu) {
    openMenu.remove();
    openMenu = null;
  }
}

export function contextMenu(items, position) {
  closeContextMenu();
  const menu = el('div', { class: 'ctx-menu' });
  for (const item of items) {
    if (!item) continue;
    if (item.separator) {
      menu.append(el('div', { class: 'ctx-sep' }));
      continue;
    }
    menu.append(
      el(
        'button',
        {
          class: `ctx-item ${item.danger ? 'danger' : ''}`,
          type: 'button',
          onclick: () => {
            closeContextMenu();
            if (item.onSelect) item.onSelect();
          },
        },
        [
          item.icon ? icon(item.icon, 16) : el('span', { class: 'ctx-icon' }),
          el('span', { class: 'ctx-label', text: item.label }),
          item.hint ? el('span', { class: 'ctx-hint', text: item.hint }) : null,
        ],
      ),
    );
  }
  document.body.append(menu);
  const rect = menu.getBoundingClientRect();
  const x = Math.max(8, Math.min(position.x, window.innerWidth - rect.width - 10));
  const y = Math.max(8, Math.min(position.y, window.innerHeight - rect.height - 10));
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  menu.classList.add('in');
  openMenu = menu;

  const dismiss = (event) => {
    if (!menu.contains(event.target)) {
      closeContextMenu();
      window.removeEventListener('pointerdown', dismiss, true);
    }
  };
  setTimeout(() => window.addEventListener('pointerdown', dismiss, true), 0);
  return menu;
}

/* --------------------------------------------------------------- long press */

export function onLongPress(node, handler, delay = 480) {
  let timer = null;
  let origin = null;

  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    origin = null;
  };

  node.addEventListener('pointerdown', (event) => {
    if (event.button === 2) return;
    origin = { x: event.clientX, y: event.clientY };
    timer = setTimeout(() => {
      timer = null;
      handler(origin);
    }, delay);
  });
  node.addEventListener('pointermove', (event) => {
    if (!timer || !origin) return;
    if (Math.abs(event.clientX - origin.x) > 8 || Math.abs(event.clientY - origin.y) > 8) cancel();
  });
  node.addEventListener('pointerup', cancel);
  node.addEventListener('pointercancel', cancel);
  node.addEventListener('pointerleave', cancel);
  node.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    cancel();
    handler({ x: event.clientX, y: event.clientY });
  });
}

/* ------------------------------------------------------------------ inputs */

export function numberField(options) {
  const {
    label,
    value,
    min = -100000,
    max = 100000,
    step = 1,
    suffix = '',
    onInput,
    onCommit,
  } = options;
  const input = el('input', {
    class: 'num-input',
    type: 'number',
    'aria-label': label || null,
    value: Number.isFinite(value) ? Math.round(value * 100) / 100 : '',
    step,
    inputmode: 'decimal',
  });
  input.min = String(min);
  input.max = String(max);

  const apply = () => {
    const parsed = parseFloat(input.value);
    if (Number.isFinite(parsed)) onInput(Math.max(min, Math.min(max, parsed)));
  };
  input.addEventListener('input', apply);
  input.addEventListener('change', () => {
    apply();
    if (onCommit) onCommit();
  });

  const wrap = el('label', { class: 'num-field' }, [
    el('span', { class: 'num-label', text: label }),
    input,
    suffix ? el('span', { class: 'num-suffix', text: suffix }) : null,
  ]);
  wrap.setValue = (next) => {
    if (document.activeElement === input) return;
    input.value = Number.isFinite(next) ? Math.round(next * 100) / 100 : '';
  };
  return wrap;
}

export function iconButton(name, options = {}) {
  const { title, onClick, active = false, size = 18, className = '' } = options;
  return el(
    'button',
    {
      class: `ico ${active ? 'is-active' : ''} ${className}`,
      type: 'button',
      title,
      'aria-label': title || name,
      onclick: onClick,
    },
    [icon(name, size)],
  );
}

export function segmented(options, value, onChange) {
  const wrap = el('div', { class: 'seg' });
  for (const option of options) {
    wrap.append(
      el('button', {
        class: `seg-btn ${option.value === value ? 'is-active' : ''}`,
        type: 'button',
        text: option.label,
        onclick: () => onChange(option.value),
      }),
    );
  }
  return wrap;
}

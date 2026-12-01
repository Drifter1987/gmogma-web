/**
 * Present mode: the selected frame full screen. An interaction either replaces the
 * frame or opens its target as an overlay at a chosen position, over a scrim, with
 * a tap outside closing it. Taps, drags, waits and two-finger taps drive it.
 */
import { el } from './dom.js';
import * as store from '../state/store.js';
import { renderFrameToCanvas } from '../core/render.js';
import { collectFrames } from '../core/export.js';

const EASING = {
  linear: 'linear',
  'ease-in': 'ease-in',
  'ease-out': 'ease-out',
  'ease-in-out': 'ease-in-out',
};

const DIRECTION = {
  'slide-left': [-1, 0],
  'slide-right': [1, 0],
  'slide-up': [0, -1],
  'slide-down': [0, 1],
};

const MARGIN = 24;

function prefersReducedMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

export function openPresent(startFrameId) {
  const file = store.activeFile();
  const page = store.activePage();
  if (!file || !page) return null;

  const frames = collectFrames(page, file);
  if (!frames.length) return null;

  let index = Math.max(0, frames.findIndex((frame) => frame.id === startFrameId));
  let timer = null;
  let press = null;
  const history = [];
  const overlays = [];

  const stage = el('div', { class: 'present-stage' });
  const overlay = el('div', { class: 'present' }, [
    stage,
    el('div', { class: 'present-bar' }, [
      el('span', { class: 'present-name' }),
      el('button', { class: 'btn ghost', type: 'button', text: 'Exit', onclick: () => close() }),
    ]),
    el('div', {
      class: 'present-hint',
      text: 'Tap, drag or wait to continue · two-finger tap closes the overlay or goes back',
    }),
  ]);
  document.body.append(overlay);

  /* ------------------------------------------------------------ interactions */

  function interactionsFor(frame) {
    return frame ? store.interactionsFor(frame.id) : [];
  }

  function firstInteraction(frame, trigger) {
    return interactionsFor(frame).find((link) => (link.trigger || 'click') === trigger) || null;
  }

  function topFrame() {
    return overlays.length ? overlays[overlays.length - 1].frame : frames[index];
  }

  function follow(link) {
    if (!link) return false;

    if (link.overlay) {
      const frame = frames.find((entry) => entry.id === link.to);
      if (!frame) return false;
      overlays.push({ frame, link });
      draw(null);
      return true;
    }

    const target = frames.findIndex((frame) => frame.id === link.to);
    if (target < 0) return false;
    overlays.length = 0;
    go(target, link);
    return true;
  }

  function advanceTap() {
    const frame = topFrame();
    const link = firstInteraction(frame, 'click');
    if (link && follow(link)) return;
    if (overlays.length) return;
    if (index + 1 < frames.length) go(index + 1, null);
  }

  function advanceDrag() {
    const frame = topFrame();
    const link = firstInteraction(frame, 'drag');
    if (link && follow(link)) return;
    advanceTap();
  }

  function scheduleDelay() {
    clearTimeout(timer);
    timer = null;
    const frame = topFrame();
    if (!frame) return;
    const link = interactionsFor(frame).find(
      (entry) => entry.trigger === 'delay' && entry.to !== frame.id,
    );
    if (!link) return;
    const seconds = Math.min(10, Math.max(0.1, Number(link.delay) || 0.6));
    timer = setTimeout(() => follow(link), seconds * 1000);
  }

  /* ------------------------------------------------------------------ drawing */

  function draw(link) {
    const frame = frames[index];
    if (!frame) return;
    clearTimeout(timer);

    const rect = overlay.getBoundingClientRect();
    const scale = Math.min(rect.width / frame.w, rect.height / frame.h) * 0.94;
    const previous = stage.querySelector('.present-frame');
    const canvas = scale > 0 && Number.isFinite(scale) ? renderFrameToCanvas(file, page, frame, scale * 2) : null;

    if (canvas) {
      canvas.className = 'present-frame';
      canvas.style.width = `${frame.w * scale}px`;
      canvas.style.height = `${frame.h * scale}px`;
      stage.append(canvas);
      animate(previous, canvas, link);
    }

    renderOverlays(rect);
    updateName();
    scheduleDelay();
  }

  function overlayBox(frame, position, rect) {
    const scale = Math.min((rect.width * 0.82) / frame.w, (rect.height * 0.82) / frame.h, 1);
    const width = Math.max(80, Math.round(frame.w * scale));
    const height = Math.max(80, Math.round(frame.h * scale));

    switch (position) {
      case 'top-left':
        return { x: MARGIN, y: MARGIN, width, height };
      case 'top-center':
        return { x: (rect.width - width) / 2, y: MARGIN, width, height };
      case 'bottom-sheet':
        return { x: 0, y: rect.height - height, width: rect.width, height };
      default:
        return { x: (rect.width - width) / 2, y: (rect.height - height) / 2, width, height };
    }
  }

  function renderOverlays(rect) {
    let host = stage.querySelector('.present-overlays');
    if (!overlays.length) {
      if (host) host.remove();
      return;
    }
    if (!host) {
      host = el('div', { class: 'present-overlays' });
      stage.append(host);
    }
    host.innerHTML = '';

    if (overlays.some((entry) => entry.link.dim !== false)) {
      host.append(el('div', { class: 'present-scrim' }));
    }

    for (const entry of overlays) {
      const box = overlayBox(entry.frame, entry.link.position || 'center', rect);
      const canvas = renderFrameToCanvas(file, page, entry.frame, 2);
      canvas.className = 'present-overlay';
      canvas.style.left = `${box.x}px`;
      canvas.style.top = `${box.y}px`;
      canvas.style.width = `${box.width}px`;
      canvas.style.height = `${box.height}px`;
      host.append(canvas);
    }
  }

  function updateName() {
    const nameNode = overlay.querySelector('.present-name');
    const frame = topFrame();
    if (!nameNode || !frame) return;
    const extra = overlays.length ? ` · overlay ${overlays.length}` : '';
    nameNode.textContent = `${frame.name} · ${index + 1} of ${frames.length}${extra}`;
  }

  function animate(previous, next, link) {
    const transition = (link && link.transition) || 'instant';
    if (!previous) return;
    if (!next || transition === 'instant' || prefersReducedMotion()) {
      previous.remove();
      return;
    }

    const seconds = Math.min(2, Math.max(0.1, Number(link.duration) || 0.3));
    const options = {
      duration: seconds * 1000,
      easing: EASING[link.easing] || 'ease-out',
      fill: 'forwards',
    };

    for (const node of [previous, next]) {
      node.style.position = 'absolute';
      node.style.inset = '0';
      node.style.margin = 'auto';
      node.style.pointerEvents = 'none';
    }

    const direction = DIRECTION[transition];

    if (transition === 'move-in') {
      previous.animate([{ opacity: 1 }, { opacity: 0 }], options);
      next.animate(
        [{ opacity: 0, transform: 'scale(0.94)' }, { opacity: 1, transform: 'scale(1)' }],
        options,
      );
    } else if (direction) {
      const distance = Math.round(Math.min(overlay.getBoundingClientRect().width, 640));
      const from = `translate(${direction[0] * distance}px, ${direction[1] * distance}px)`;
      const to = `translate(${-direction[0] * distance}px, ${-direction[1] * distance}px)`;
      const push = transition === 'push';
      previous.animate(
        [{ opacity: 1, transform: 'none' }, { opacity: push ? 1 : 0, transform: push ? to : 'none' }],
        options,
      );
      next.animate([{ opacity: push ? 1 : 0, transform: from }, { opacity: 1, transform: 'none' }], options);
    } else {
      previous.animate([{ opacity: 1 }, { opacity: 0 }], options);
      next.animate([{ opacity: 0 }, { opacity: 1 }], options);
    }

    setTimeout(() => previous.remove(), seconds * 1000 + 60);
  }

  /* --------------------------------------------------------------- navigation */

  function go(nextIndex, link) {
    if (nextIndex < 0 || nextIndex >= frames.length) return;
    history.push(index);
    index = nextIndex;
    draw(link);
  }

  function closeTopOverlay() {
    if (!overlays.length) return false;
    overlays.pop();
    draw(null);
    return true;
  }

  function back() {
    if (closeTopOverlay()) return;
    clearTimeout(timer);
    if (history.length) {
      index = history.pop();
      draw(null);
    } else if (index > 0) {
      index -= 1;
      draw(null);
    }
  }

  function close() {
    clearTimeout(timer);
    window.removeEventListener('keydown', onKey, true);
    overlay.classList.remove('in');
    setTimeout(() => overlay.remove(), 220);
  }

  function onKey(event) {
    if (event.key === 'Escape') close();
    else if (event.key === 'ArrowRight' || event.key === ' ') advanceTap();
    else if (event.key === 'ArrowLeft') back();
  }

  overlay.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    press = { x: event.clientX, y: event.clientY };
  });
  overlay.addEventListener('pointerup', (event) => {
    if (event.target.closest('button') || !press) return;
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    press = null;

    if (Math.hypot(dx, dy) > 40) {
      advanceDrag();
      return;
    }

    if (overlays.length) {
      const top = overlays[overlays.length - 1];
      const box = stage.getBoundingClientRect();
      const rect = overlayBox(top.frame, top.link.position || 'center', {
        width: box.width,
        height: box.height,
      });
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;
      const inside =
        x >= rect.x && y >= rect.y && x <= rect.x + rect.width && y <= rect.y + rect.height;
      if (!inside) {
        overlays.pop();
        draw(null);
        return;
      }
    }

    advanceTap();
  });
  overlay.addEventListener('touchstart', (event) => {
    if (event.touches && event.touches.length === 2) {
      event.preventDefault();
      back();
    }
  }, { passive: false });
  window.addEventListener('keydown', onKey, true);

  draw(null);
  requestAnimationFrame(() => overlay.classList.add('in'));

  return { close, next: advanceTap, back };
}

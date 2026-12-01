/**
 * Present mode: the selected frame full screen. A tap fires the frame's first
 * click interaction, a drag of more than 40 pt its first drag interaction and a
 * delay its first delayed one, each animating through its own transition; a
 * two-finger tap goes back.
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

  const stage = el('div', { class: 'present-stage' });
  const overlay = el('div', { class: 'present' }, [
    stage,
    el('div', { class: 'present-bar' }, [
      el('span', { class: 'present-name' }),
      el('button', { class: 'btn ghost', type: 'button', text: 'Exit', onclick: () => close() }),
    ]),
    el('div', { class: 'present-hint', text: 'Tap, drag or wait to continue · two-finger tap to go back' }),
  ]);
  document.body.append(overlay);

  /* ------------------------------------------------------------ interactions */

  function interactions() {
    const frame = frames[index];
    return frame ? store.interactionsFor(frame.id) : [];
  }

  function firstInteraction(trigger) {
    return interactions().find((link) => (link.trigger || 'click') === trigger) || null;
  }

  function follow(link) {
    const target = frames.findIndex((frame) => frame.id === link.to);
    if (target < 0) return false;
    go(target, link);
    return true;
  }

  function advanceTap() {
    const link = firstInteraction('click');
    if (link && follow(link)) return;
    if (index + 1 < frames.length) go(index + 1, null);
  }

  function advanceDrag() {
    const link = firstInteraction('drag');
    if (link && follow(link)) return;
    advanceTap();
  }

  function scheduleDelay() {
    clearTimeout(timer);
    timer = null;
    const link = firstInteraction('delay');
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

    const nameNode = overlay.querySelector('.present-name');
    if (nameNode) nameNode.textContent = `${frame.name} · ${index + 1} of ${frames.length}`;
    scheduleDelay();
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

  function go(nextIndex, link) {
    if (nextIndex < 0 || nextIndex >= frames.length) return;
    history.push(index);
    index = nextIndex;
    draw(link);
  }

  function back() {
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
    if (Math.hypot(dx, dy) > 40) advanceDrag();
    else advanceTap();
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

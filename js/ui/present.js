/**
 * Present mode: the selected frame full screen, a tap advances (following a
 * prototype link when there is one), a two-finger tap goes back.
 */
import { el, icon } from './dom.js';
import * as store from '../state/store.js';
import { renderFrameToCanvas } from '../core/render.js';
import { collectFrames } from '../core/export.js';

export function openPresent(startFrameId) {
  const file = store.activeFile();
  const page = store.activePage();
  if (!file || !page) return null;

  const frames = collectFrames(page, file);
  if (!frames.length) return null;

  let index = Math.max(0, frames.findIndex((frame) => frame.id === startFrameId));
  const history = [];

  const stage = el('div', { class: 'present-stage' });
  const overlay = el('div', { class: 'present' }, [
    stage,
    el('div', { class: 'present-bar' }, [
      el('span', { class: 'present-name' }),
      el('button', { class: 'btn ghost', type: 'button', text: 'Exit', onclick: () => close() }),
    ]),
    el('div', { class: 'present-hint', text: 'Tap to continue · two-finger tap to go back' }),
  ]);
  document.body.append(overlay);

  function draw() {
    const frame = frames[index];
    if (!frame) return;
    const rect = overlay.getBoundingClientRect();
    const scale = Math.min(rect.width / frame.w, rect.height / frame.h) * 0.94;
    stage.innerHTML = '';
    if (scale > 0 && Number.isFinite(scale)) {
      const canvas = renderFrameToCanvas(file, page, frame, scale * 2);
      canvas.className = 'present-frame';
      canvas.style.width = `${frame.w * scale}px`;
      canvas.style.height = `${frame.h * scale}px`;
      stage.append(canvas);
    }
    const nameNode = overlay.querySelector('.present-name');
    if (nameNode) nameNode.textContent = `${frame.name} · ${index + 1} of ${frames.length}`;
  }

  function go(nextIndex) {
    if (nextIndex < 0 || nextIndex >= frames.length) return;
    history.push(index);
    index = nextIndex;
    draw();
  }

  function next() {
    const current = frames[index];
    const link = store.linkFor(current.id);
    if (link) {
      const target = frames.findIndex((frame) => frame.id === link.to);
      if (target >= 0) {
        go(target);
        return;
      }
    }
    if (index + 1 < frames.length) go(index + 1);
  }

  function back() {
    if (history.length) {
      index = history.pop();
      draw();
    } else if (index > 0) {
      index -= 1;
      draw();
    }
  }

  function close() {
    window.removeEventListener('keydown', onKey, true);
    overlay.classList.remove('in');
    setTimeout(() => overlay.remove(), 220);
  }

  function onKey(event) {
    if (event.key === 'Escape') close();
    else if (event.key === 'ArrowRight' || event.key === ' ') next();
    else if (event.key === 'ArrowLeft') back();
  }

  overlay.addEventListener('click', (event) => {
    if (event.target.closest('button')) return;
    next();
  });
  overlay.addEventListener('touchstart', (event) => {
    if (event.touches && event.touches.length === 2) {
      event.preventDefault();
      back();
    }
  }, { passive: false });
  window.addEventListener('keydown', onKey, true);

  draw();
  requestAnimationFrame(() => overlay.classList.add('in'));

  return { close, next, back };
}

/**
 * Boot: pick the view (Home or Editor) from the store and keep it mounted.
 */
import { init, subscribe, state } from './state/store.js';
import { mountHome } from './ui/home.js';
import { mountEditor } from './ui/editor.js';

const app = document.getElementById('app');
let view = null;
let kind = null;

function render() {
  if (!state.ready) return;
  const nextKind = state.fileId ? 'editor' : 'home';
  if (nextKind === kind && view) return;
  if (view && view.destroy) {
    try {
      view.destroy();
    } catch (err) {
      console.error(err);
    }
  }
  app.innerHTML = '';
  kind = nextKind;
  view = nextKind === 'editor' ? mountEditor(app) : mountHome(app);
}

subscribe((reason) => {
  if (reason === 'open') render();
});

function boot() {
  app.innerHTML = '<div class="boot"><span class="boot-mark"></span><span class="boot-text">gmogma</span></div>';
  init()
    .then(() => render())
    .catch((err) => {
      console.error(err);
      app.innerHTML = `<div class="boot"><p class="boot-error">gmogma could not start.<br>${String(
        err && err.message ? err.message : err,
      )}</p></div>`;
    });
}

boot();

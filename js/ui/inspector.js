/**
 * The inspector: everything about the current selection — position, fill,
 * stroke, effects, typography, auto layout, prototype links, export and styles.
 * Structure is rebuilt only when the selection changes; values are synced in
 * place so typing never loses focus.
 */
import {
  el,
  icon,
  iconButton,
  numberField,
  toast,
  openSheet,
  promptDialog,
} from './dom.js';
import * as store from '../state/store.js';
import * as Model from '../core/model.js';
import * as Geo from '../core/geometry.js';
import * as TextMod from '../core/text.js';
import {
  exportFrameBlob,
  exportPagePDFBlob,
  exportSelectionBlob,
  shareOrDownload,
  collectFrames,
} from '../core/export.js';
import { pickImage } from './media.js';
import { formatBytes } from '../core/utils.js';

let gestureTimer = null;
let gestureLabel = null;
let protoDrag = { id: null };

function flushGesture() {
  clearTimeout(gestureTimer);
  if (store.state.gesture) store.endGesture();
  gestureLabel = null;
}

function liveEdit(label, apply) {
  if (!store.state.gesture || gestureLabel !== label) {
    if (store.state.gesture) store.endGesture();
    store.beginGesture(label);
    gestureLabel = label;
  }
  apply();
  store.touch();
  clearTimeout(gestureTimer);
  gestureTimer = setTimeout(() => {
    if (store.state.gesture) store.endGesture();
    gestureLabel = null;
  }, 900);
}

export function createInspector(container, options = {}) {
  let signature = '';
  let syncers = [];

  function refresh() {
    const layers = store.selectionLayers();
    const file = store.activeFile();
    const one = layers.length === 1 ? layers[0] : null;
    const nextSignature = JSON.stringify({
      ids: store.state.selection,
      types: layers.map((layer) => layer.type),
      page: store.state.pageId,
      file: store.state.fileId,
      tool: store.state.tool,
      fill: one ? one.fill.type : null,
      strokeOn: one ? !!one.stroke.enabled : null,
      strokeStyle: one ? one.stroke.style : null,
      shadowOn: one ? !!one.shadow.enabled : null,
      auto: one ? !!one.autoLayout.enabled : null,
      sizing: one && one.text ? one.text.sizing : null,
      align: one && one.text ? one.text.align : null,
      styles: file ? (file.styles || []).length : 0,
      exportSettings: file ? JSON.stringify(file.exportSettings || {}) : '',
      links: file ? JSON.stringify(file.links || []) : '',
      palette: JSON.stringify(store.state.settings.palette || []),
    });
    if (nextSignature !== signature) {
      signature = nextSignature;
      build();
    } else {
      for (const sync of syncers) sync();
    }
  }

  /* ------------------------------------------------------------------ atoms */

  function section(title, children, opts = {}) {
    const body = children.filter(Boolean);
    if (!body.length) return null;
    return el('section', { class: `insp ${opts.class || ''}` }, [
      el('header', { class: 'insp-head' }, [
        el('h3', { text: title }),
        opts.action || null,
      ]),
      el('div', { class: 'insp-body' }, body),
    ]);
  }

  function row(...children) {
    return el('div', { class: 'insp-row' }, children.filter(Boolean));
  }

  function label(text) {
    return el('span', { class: 'insp-label', text });
  }

  function num(key, text, getter, setter, opts = {}) {
    const field = numberField({
      label: text,
      value: getter(),
      step: opts.step || 1,
      min: opts.min,
      max: opts.max,
      onInput: (value) => setter(value, false),
      onCommit: () => setter(getter(), true),
    });
    field.dataset.key = key;
    syncers.push(() => {
      const next = getter();
      if (Number.isFinite(next)) field.setValue(next);
    });
    return field;
  }

  function selectField(key, items, value, onChange) {
    const select = el('select', { class: 'select-input' });
    for (const item of items) {
      const option = el('option', { value: String(item.value), text: item.label });
      if (String(item.value) === String(value)) option.selected = true;
      select.append(option);
    }
    select.dataset.key = key;
    select.addEventListener('change', () => onChange(select.value));
    return select;
  }

  function toggle(key, value, onChange, text) {
    const button = el(
      'button',
      {
        class: `switch ${value ? 'on' : ''}`,
        type: 'button',
        role: 'switch',
        'aria-checked': String(!!value),
      },
      [el('span', { class: 'switch-knob' })],
    );
    button.addEventListener('click', () => {
      const next = !button.classList.contains('on');
      button.classList.toggle('on', next);
      onChange(next);
    });
    if (text) return el('div', { class: 'insp-row between' }, [label(text), button]);
    return button;
  }

  function colorField(key, value, onChange, extra) {
    const input = el('input', { type: 'color', class: 'color-input', value: normalizeHex(value) });
    input.dataset.key = key;
    input.addEventListener('input', () => onChange(input.value));
    const wrap = el('div', { class: 'color-field' }, [input, el('span', { class: 'color-hex', text: normalizeHex(value).toUpperCase() })]);
    syncers.push(() => {
      input.value = normalizeHex(storeColorValue(key) || value);
    });
    if (extra) wrap.append(extra);
    return wrap;
  }

  // Colour fields register a reader so a sync can trace the live value.
  const colorReaders = new Map();
  function storeColorValue(key) {
    const reader = colorReaders.get(key);
    return reader ? reader() : null;
  }

  function colorControl(key, getter, setter) {
    colorReaders.set(key, getter);
    const value = normalizeHex(getter() || '#ffffff');
    const input = el('input', { type: 'color', class: 'color-input', value });
    input.dataset.key = key;
    input.addEventListener('input', () => setter(input.value, false));
    input.addEventListener('change', () => setter(input.value, true));
    const hex = el('span', { class: 'color-hex', text: value.toUpperCase() });
    syncers.push(() => {
      const next = normalizeHex(getter() || '#ffffff');
      if (document.activeElement !== input) input.value = next;
      hex.textContent = next.toUpperCase();
    });
    return el('div', { class: 'color-field' }, [input, hex]);
  }

  function normalizeHex(value) {
    if (typeof value !== 'string') return '#ffffff';
    if (/^#[0-9a-f]{6}$/i.test(value)) return value;
    if (/^#[0-9a-f]{3}$/i.test(value)) {
      return `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`;
    }
    if (/^#[0-9a-f]{8}$/i.test(value)) return value.slice(0, 7);
    return '#ffffff';
  }

  /** The saved colours, one tap from the fill colour of the selection. */
  function paletteStrip() {
    return el('div', { class: 'insp-row' }, [
      label('Palette'),
      el('div', { class: 'style-row' }, (store.state.settings.palette || []).map((entry) =>
        el('button', {
          class: 'style-chip',
          type: 'button',
          title: `Apply ${entry.name}`,
          onclick: () => {
            store.changeLayers('Fill colour', ids, { fill: { color: entry.color } });
            refresh();
          },
        }, [
          el('span', { class: 'style-dot', style: { background: entry.color } }),
          el('span', { text: entry.name }),
        ]),
      )),
    ]);
  }

  /* ------------------------------------------------------------------ build */

  function build() {
    colorReaders.clear();
    syncers = [];
    container.innerHTML = '';

    const file = store.activeFile();
    const page = store.activePage();
    if (!file || !page) return;

    const layers = store.selectionLayers();
    const ids = store.state.selection;
    const one = layers.length === 1 ? layers[0] : null;

    if (!layers.length) {
      buildEmptyState(file, page);
      return;
    }

    container.append(el('div', { class: 'insp-title' }, [
      icon('square', 14),
      el('span', { text: layers.length > 1 ? `${layers.length} layers selected` : one.name }),
    ]));

    /* ---- align + tidy */
    const alignButtons = [
      ['left', 'alignLeft', 'Align left'],
      ['hcenter', 'alignCenterH', 'Align horizontal centres'],
      ['right', 'alignRight', 'Align right'],
      ['top', 'alignTop', 'Align top'],
      ['vcenter', 'alignCenterV', 'Align vertical centres'],
      ['bottom', 'alignBottom', 'Align bottom'],
    ].map(([mode, glyph, title]) =>
      iconButton(glyph, {
        title,
        size: 16,
        onClick: () => store.commit('Align', () => Geo.alignLayers(store.selectionLayers(), mode)),
      }),
    );

    const distributeRow = el('div', { class: 'insp-iconrow' }, [
      iconButton('distH', {
        title: 'Distribute horizontally',
        size: 16,
        onClick: () => store.commit('Distribute', () => Geo.distributeLayers(store.selectionLayers(), 'x')),
      }),
      iconButton('distV', {
        title: 'Distribute vertically',
        size: 16,
        onClick: () => store.commit('Distribute', () => Geo.distributeLayers(store.selectionLayers(), 'y')),
      }),
    ]);

    const alignSection = section('Arrange', [
      el('div', { class: 'insp-iconrow' }, alignButtons),
      layers.length > 2 ? distributeRow : null,
      layers.length > 2
        ? el('button', {
            class: 'btn subtle wide',
            type: 'button',
            text: 'Tidy up into a grid',
            onclick: () => {
              store.commit('Tidy up', () => {
                const cols = Math.ceil(Math.sqrt(store.selectionLayers().length));
                Geo.tidyLayers(store.selectionLayers(), cols);
              });
            },
          })
        : null,
      el('div', { class: 'insp-iconrow' }, [
        iconButton('rotate', {
          title: 'Rotate 90° clockwise',
          size: 16,
          onClick: () =>
            store.commit('Rotate', () => {
              for (const layer of store.selectionLayers()) {
                const box = Geo.layerAABB(layer);
                Geo.rotateTree(layer, box.x + box.w / 2, box.y + box.h / 2, 90);
              }
            }),
        }),
        iconButton('flipH', {
          title: 'Flip horizontally',
          size: 16,
          onClick: () => store.commit('Flip', () => store.selectionLayers().forEach((l) => Geo.flipTree(l, 'x'))),
        }),
        iconButton('flipV', {
          title: 'Flip vertically',
          size: 16,
          onClick: () => store.commit('Flip', () => store.selectionLayers().forEach((l) => Geo.flipTree(l, 'y'))),
        }),
      ]),
    ]);

    /* ---- position */
    const positionRows = [];
    if (one) {
      positionRows.push(
        row(
          num('x', 'X', () => Geo.layerAABB(one).x, (value, commit) => {
            const apply = () => Geo.moveTreeTo(one, value, Geo.layerAABB(one).y);
            if (commit) store.commit('Move', apply);
            else liveEdit('Move', apply);
          }),
          num('y', 'Y', () => Geo.layerAABB(one).y, (value, commit) => {
            const apply = () => Geo.moveTreeTo(one, Geo.layerAABB(one).x, value);
            if (commit) store.commit('Move', apply);
            else liveEdit('Move', apply);
          }),
        ),
        row(
          num('w', 'W', () => Math.round(one.w), (value, commit) => {
            const apply = () => Geo.setLayerBox(one, { w: Math.max(1, value) });
            if (commit) store.commit('Resize', apply);
            else liveEdit('Resize', apply);
          }),
          num('h', 'H', () => Math.round(one.h), (value, commit) => {
            const apply = () => Geo.setLayerBox(one, { h: Math.max(1, value) });
            if (commit) store.commit('Resize', apply);
            else liveEdit('Resize', apply);
          }),
        ),
        row(
          num('rotation', 'Angle', () => Math.round(one.rotation || 0), (value, commit) => {
            const apply = () => {
              const delta = value - (one.rotation || 0);
              if (delta) {
                const box = Geo.layerAABB(one);
                Geo.rotateTree(one, box.x + box.w / 2, box.y + box.h / 2, delta);
              }
            };
            if (commit) store.commit('Rotate', apply);
            else liveEdit('Rotate', apply);
          }, { step: 1 }),
          ['rect', 'frame', 'ellipse', 'sticky', 'image'].includes(one.type)
            ? num('radius', 'Radius', () => Math.round(one.radius || 0), (value, commit) => {
                if (commit) store.changeLayers('Radius', ids, { radius: Math.max(0, value) });
                else liveEdit('Radius', () => store.patchLayers(ids, { radius: Math.max(0, value) }, { live: true }));
              })
            : null,
        ),
      );
    } else {
      positionRows.push(
        el('p', { class: 'insp-note', text: `${layers.length} layers — use Arrange for alignment.` }),
      );
    }

    /* ---- fill */
    const fillType = one ? one.fill.type : 'solid';
    const fillSection = section('Fill', [
      el('div', { class: 'seg' },
        ['none', 'solid', 'gradient', 'image'].map((type) =>
          el('button', {
            class: `seg-btn ${fillType === type ? 'is-active' : ''}`,
            type: 'button',
            text: type === 'none' ? 'None' : type === 'solid' ? 'Solid' : type === 'gradient' ? 'Gradient' : 'Image',
            onclick: () => {
              if (type === 'image') {
                chooseImageFill();
                return;
              }
              const patch = { fill: { type } };
              store.changeLayers('Fill', ids, patch);
              refresh();
            },
          }),
        ),
      ),
      fillType !== 'image' && fillType !== 'none' && one
        ? colorControl(
            'fill',
            () => store.selectionLayers()[0]?.fill?.color || '#ffffff',
            (value, commit) => {
              if (commit) store.changeLayers('Fill colour', ids, { fill: { color: value } });
              else liveEdit('Fill colour', () => store.patchLayers(ids, { fill: { color: value } }, { live: true }));
            },
          )
        : null,
      layers.length && (store.state.settings.palette || []).length ? paletteStrip() : null,
      fillType === 'gradient' && one ? gradientControls() : null,
      fillType === 'image' && one ? imageControls() : null,
    ]);

    function gradientControls() {
      const stopsOf = () => store.selectionLayers()[0]?.fill?.stops || [];
      return el('div', { class: 'stack' }, [
        row(
          el('div', { class: 'stop-list' }, [
            colorControl(
              'stop0',
              () => stopsOf()[0]?.color || '#7b61ff',
              (value, commit) => {
                const stops = stopsOf().map((stop, index) => (index === 0 ? { ...stop, color: value } : stop));
                if (commit) store.changeLayers('Gradient', ids, { fill: { stops } });
                else liveEdit('Gradient', () => store.patchLayers(ids, { fill: { stops } }, { live: true }));
              },
            ),
            colorControl(
              'stop1',
              () => stopsOf()[1]?.color || '#22d3ee',
              (value, commit) => {
                const stops = stopsOf().map((stop, index) => (index === 1 ? { ...stop, color: value } : stop));
                if (commit) store.changeLayers('Gradient', ids, { fill: { stops } });
                else liveEdit('Gradient', () => store.patchLayers(ids, { fill: { stops } }, { live: true }));
              },
            ),
          ]),
        ),
        row(
          num('angle', 'Angle', () => Math.round(one.fill.angle || 0), (value, commit) => {
            if (commit) store.changeLayers('Gradient angle', ids, { fill: { angle: value } });
            else liveEdit('Gradient angle', () => store.patchLayers(ids, { fill: { angle: value } }, { live: true }));
          }, { min: -360, max: 360 }),
        ),
      ]);
    }

    function imageControls() {
      const hasImage = !!(one.fill.imageId && store.activeFile().images[one.fill.imageId]);
      return el('div', { class: 'stack' }, [
        el('button', {
          class: 'btn subtle wide',
          type: 'button',
          text: hasImage ? 'Replace photo' : 'Choose photo',
          onclick: chooseImageFill,
        }),
        row(
          el('div', { class: 'seg' }, ['fill', 'stretch'].map((mode) =>
            el('button', {
              class: `seg-btn ${one.fill.imageMode === mode ? 'is-active' : ''}`,
              type: 'button',
              text: mode === 'fill' ? 'Fill' : 'Stretch',
              onclick: () => {
                store.changeLayers('Image mode', ids, { fill: { imageMode: mode } });
                refresh();
              },
            }),
          )),
        ),
        row(
          num('imageScale', 'Crop zoom', () => Number((one.fill.imageScale || 1).toFixed(2)), (value, commit) => {
            const patch = { fill: { imageScale: Math.max(0.1, value) } };
            if (commit) store.changeLayers('Crop', ids, patch);
            else liveEdit('Crop', () => store.patchLayers(ids, patch, { live: true }));
          }, { step: 0.05, min: 0.1, max: 6 }),
        ),
        row(
          num('imageX', 'Crop X', () => Math.round(one.fill.imageX || 0), (value, commit) => {
            const patch = { fill: { imageX: value } };
            if (commit) store.changeLayers('Crop', ids, patch);
            else liveEdit('Crop', () => store.patchLayers(ids, patch, { live: true }));
          }),
          num('imageY', 'Crop Y', () => Math.round(one.fill.imageY || 0), (value, commit) => {
            const patch = { fill: { imageY: value } };
            if (commit) store.changeLayers('Crop', ids, patch);
            else liveEdit('Crop', () => store.patchLayers(ids, patch, { live: true }));
          }),
        ),
        hasImage
          ? el('button', {
              class: 'btn ghost wide',
              type: 'button',
              text: 'Reset crop',
              onclick: () => store.changeLayers('Crop', ids, { fill: { imageScale: 1, imageX: 0, imageY: 0 } }),
            })
          : null,
      ]);
    }

    /* ---- stroke */
    const stroke = one ? one.stroke : null;
    const strokeSection = one
      ? section('Stroke', [
          toggle('stroke', !!(stroke && stroke.enabled), (value) => {
            store.changeLayers('Stroke', ids, { stroke: { enabled: value } });
            refresh();
          }, 'Stroke'),
          stroke && stroke.enabled ? colorControl('strokeColor', () => store.selectionLayers()[0]?.stroke?.color || '#15151c', (value, commit) => {
            if (commit) store.changeLayers('Stroke colour', ids, { stroke: { color: value } });
            else liveEdit('Stroke colour', () => store.patchLayers(ids, { stroke: { color: value } }, { live: true }));
          }) : null,
          stroke && stroke.enabled
            ? row(
                num('strokeWidth', 'Width', () => Math.round(store.selectionLayers()[0]?.stroke?.width || 1), (value, commit) => {
                  const patch = { stroke: { width: Math.max(0, value) } };
                  if (commit) store.changeLayers('Stroke width', ids, patch);
                  else liveEdit('Stroke width', () => store.patchLayers(ids, patch, { live: true }));
                }, { min: 0, max: 40 }),
              )
            : null,
          stroke && stroke.enabled
            ? row(
                el('div', { class: 'seg' }, ['solid', 'dashed'].map((style) =>
                  el('button', {
                    class: `seg-btn ${stroke.style === style ? 'is-active' : ''}`,
                    type: 'button',
                    text: style === 'solid' ? 'Solid' : 'Dashed',
                    onclick: () => {
                      store.changeLayers('Stroke style', ids, { stroke: { style } });
                      refresh();
                    },
                  }),
                )),
                el('div', { class: 'seg' }, ['round', 'square'].map((cap) =>
                  el('button', {
                    class: `seg-btn ${stroke.cap === cap ? 'is-active' : ''}`,
                    type: 'button',
                    text: cap === 'round' ? 'Round' : 'Square',
                    onclick: () => {
                      store.changeLayers('Stroke cap', ids, { stroke: { cap } });
                      refresh();
                    },
                  }),
                )),
              )
            : null,
          stroke && stroke.enabled && stroke.style === 'dashed'
            ? row(num('dash', 'Dash', () => Math.round(store.selectionLayers()[0]?.stroke?.dash || 4), (value, commit) => {
                const patch = { stroke: { dash: Math.max(1, Math.min(24, value)) } };
                if (commit) store.changeLayers('Dash', ids, patch);
                else liveEdit('Dash', () => store.patchLayers(ids, patch, { live: true }));
              }, { min: 1, max: 24 }))
            : null,
        ])
      : null;

    /* ---- effects */
    const shadow = one ? one.shadow : null;
    const effectsSection = one
      ? section('Effects', [
          toggle('shadow', !!(shadow && shadow.enabled), (value) => {
            store.changeLayers('Shadow', ids, { shadow: { enabled: value } });
            refresh();
          }, 'Drop shadow'),
          shadow && shadow.enabled ? colorControl('shadowColor', () => store.selectionLayers()[0]?.shadow?.color || '#00000066', (value, commit) => {
            const patch = { shadow: { color: value } };
            if (commit) store.changeLayers('Shadow', ids, patch);
            else liveEdit('Shadow', () => store.patchLayers(ids, patch, { live: true }));
          }) : null,
          shadow && shadow.enabled
            ? row(
                num('shadowX', 'X', () => Math.round(store.selectionLayers()[0]?.shadow?.x || 0), (value, commit) => {
                  const patch = { shadow: { x: value } };
                  if (commit) store.changeLayers('Shadow', ids, patch);
                  else liveEdit('Shadow', () => store.patchLayers(ids, patch, { live: true }));
                }),
                num('shadowY', 'Y', () => Math.round(store.selectionLayers()[0]?.shadow?.y || 0), (value, commit) => {
                  const patch = { shadow: { y: value } };
                  if (commit) store.changeLayers('Shadow', ids, patch);
                  else liveEdit('Shadow', () => store.patchLayers(ids, patch, { live: true }));
                }),
              )
            : null,
          shadow && shadow.enabled
            ? row(num('shadowBlur', 'Blur', () => Math.round(store.selectionLayers()[0]?.shadow?.blur || 0), (value, commit) => {
                const patch = { shadow: { blur: Math.max(0, value) } };
                if (commit) store.changeLayers('Shadow', ids, patch);
                else liveEdit('Shadow', () => store.patchLayers(ids, patch, { live: true }));
              }, { min: 0, max: 120 }))
            : null,
          row(num('blur', 'Layer blur', () => Math.round(store.selectionLayers()[0]?.blur || 0), (value, commit) => {
            const patch = { blur: Math.max(0, value) };
            if (commit) store.changeLayers('Blur', ids, patch);
            else liveEdit('Blur', () => store.patchLayers(ids, patch, { live: true }));
          }, { min: 0, max: 60 })),
        ])
      : null;

    /* ---- typography */
    const texty = one && (one.type === 'text' || one.type === 'sticky') ? one : null;
    const typeSection = texty
      ? section('Typography', [
          selectField(
            'font',
            Model.FONT_FAMILIES.map((font) => ({ label: font.label, value: font.value })),
            texty.text.fontFamily,
            (value) => {
              store.changeLayers('Font', ids, { text: { fontFamily: value } });
              refresh();
            },
          ),
          row(
            selectField(
              'weight',
              Model.FONT_WEIGHTS.map((weight) => ({ label: weight.label, value: weight.value })),
              texty.text.fontWeight,
              (value) => {
                store.changeLayers('Weight', ids, { text: { fontWeight: Number(value) } });
                refresh();
              },
            ),
            num('fontSize', 'Size', () => Math.round(store.selectionLayers()[0]?.text?.fontSize || 16), (value, commit) => {
              const patch = { text: { fontSize: Math.max(4, value) } };
              if (commit) store.changeLayers('Font size', ids, patch);
              else liveEdit('Font size', () => store.patchLayers(ids, patch, { live: true }));
            }, { min: 4, max: 400 }),
          ),
          row(
            num('lineHeight', 'Line height', () => Number((store.selectionLayers()[0]?.text?.lineHeight || 1.4).toFixed(2)), (value, commit) => {
              const patch = { text: { lineHeight: Math.max(0.6, value) } };
              if (commit) store.changeLayers('Line height', ids, patch);
              else liveEdit('Line height', () => store.patchLayers(ids, patch, { live: true }));
            }, { step: 0.05, min: 0.6, max: 4 }),
            num('letterSpacing', 'Tracking', () => Number((store.selectionLayers()[0]?.text?.letterSpacing || 0).toFixed(1)), (value, commit) => {
              const patch = { text: { letterSpacing: value } };
              if (commit) store.changeLayers('Tracking', ids, patch);
              else liveEdit('Tracking', () => store.patchLayers(ids, patch, { live: true }));
            }, { step: 0.1, min: -20, max: 40 }),
          ),
          row(
            el('div', { class: 'seg' }, ['left', 'center', 'right'].map((align) =>
              el('button', {
                class: `seg-btn ${texty.text.align === align ? 'is-active' : ''}`,
                type: 'button',
                text: align === 'left' ? 'Left' : align === 'center' ? 'Centre' : 'Right',
                onclick: () => {
                  store.changeLayers('Align text', ids, { text: { align } });
                  refresh();
                },
              }),
            )),
          ),
          el('div', { class: 'seg' }, [
            ['fixed', 'Fixed'],
            ['auto-width', 'Auto width'],
            ['auto-height', 'Auto height'],
          ].map(([sizing, text]) =>
            el('button', {
              class: `seg-btn ${texty.text.sizing === sizing ? 'is-active' : ''}`,
              type: 'button',
              text,
              onclick: () => {
                store.changeLayers('Text sizing', ids, { text: { sizing } });
                refresh();
              },
            }),
          )),
        ])
      : null;

    /* ---- auto layout */
    const frameLayer = one && one.type === 'frame' ? one : null;
    const autoSection =
      frameLayer && frameLayer.children.length
        ? section('Auto layout', [
            toggle('auto', !!frameLayer.autoLayout.enabled, (value) => {
              store.commit('Auto layout', () => {
                frameLayer.autoLayout.enabled = value;
                if (value) Model.reflowAutoLayout(frameLayer);
              });
              refresh();
            }, 'Auto layout'),
            frameLayer.autoLayout.enabled
              ? row(
                  el('div', { class: 'seg' }, ['row', 'column'].map((direction) =>
                    el('button', {
                      class: `seg-btn ${frameLayer.autoLayout.direction === direction ? 'is-active' : ''}`,
                      type: 'button',
                      text: direction === 'row' ? 'Row' : 'Column',
                      onclick: () => {
                        store.commit('Auto layout', () => {
                          frameLayer.autoLayout.direction = direction;
                          Model.reflowAutoLayout(frameLayer);
                        });
                        refresh();
                      },
                    }),
                  )),
                )
              : null,
            frameLayer.autoLayout.enabled
              ? row(
                  num('gap', 'Gap', () => Math.round(store.selectionLayers()[0]?.autoLayout?.gap || 0), (value, commit) => {
                    const apply = () => {
                      frameLayer.autoLayout.gap = Math.max(0, value);
                      Model.reflowAutoLayout(frameLayer);
                    };
                    if (commit) store.commit('Auto layout', apply);
                    else liveEdit('Auto layout', apply);
                  }),
                  num('padding', 'Padding', () => Math.round(store.selectionLayers()[0]?.autoLayout?.padding || 0), (value, commit) => {
                    const apply = () => {
                      frameLayer.autoLayout.padding = Math.max(0, value);
                      Model.reflowAutoLayout(frameLayer);
                    };
                    if (commit) store.commit('Auto layout', apply);
                    else liveEdit('Auto layout', apply);
                  }),
                )
              : null,
            frameLayer.autoLayout.enabled
              ? selectField(
                  'align',
                  [
                    { label: 'Start', value: 'start' },
                    { label: 'Centre', value: 'center' },
                    { label: 'End', value: 'end' },
                  ],
                  frameLayer.autoLayout.align,
                  (value) => {
                    store.commit('Auto layout', () => {
                      frameLayer.autoLayout.align = value;
                      Model.reflowAutoLayout(frameLayer);
                    });
                    refresh();
                  },
                )
              : null,
          ])
        : null;

    /* ---- prototype */
    const frames = collectFrames(page, file);
    const interactionTargets = frameLayer ? frames.filter((frame) => frame.id !== frameLayer.id) : [];
    const interactions = frameLayer ? store.interactionsFor(frameLayer.id) : [];
    const protoSection =
      frameLayer && frames.length > 1
        ? section('Prototype', [
            interactions.length
              ? el('div', { class: 'proto-list' }, interactions.map((link) => interactionRow(link)))
              : el('p', { class: 'insp-note', text: 'None' }),
            el('button', {
              class: 'btn subtle wide',
              type: 'button',
              text: 'Add interaction',
              disabled: !interactionTargets.length,
              onclick: () => {
                if (!interactionTargets.length || !frameLayer) return;
                store.addInteraction(frameLayer.id, interactionTargets[0].id);
                if (options.onLinksChanged) options.onLinksChanged();
                refresh();
              },
            }),
            el('p', { class: 'insp-note', text: 'The first interaction whose trigger fires wins in Present.' }),
          ])
        : null;

    const TRIGGERS = [
      { label: 'Click', value: 'click' },
      { label: 'Drag', value: 'drag' },
      { label: 'After delay', value: 'delay' },
    ];
    const TRANSITIONS = [
      { label: 'Instant', value: 'instant' },
      { label: 'Dissolve', value: 'dissolve' },
      { label: 'Slide left', value: 'slide-left' },
      { label: 'Slide right', value: 'slide-right' },
      { label: 'Slide up', value: 'slide-up' },
      { label: 'Slide down', value: 'slide-down' },
      { label: 'Push', value: 'push' },
      { label: 'Move in', value: 'move-in' },
    ];
    const EASINGS = [
      { label: 'Linear', value: 'linear' },
      { label: 'Ease in', value: 'ease-in' },
      { label: 'Ease out', value: 'ease-out' },
      { label: 'Ease both', value: 'ease-in-out' },
    ];
    const OVERLAY_POSITIONS = [
      { label: 'Top left', value: 'top-left' },
      { label: 'Top centre', value: 'top-center' },
      { label: 'Centre', value: 'center' },
      { label: 'Bottom sheet', value: 'bottom-sheet' },
    ];

    function linkById(id) {
      const file = store.activeFile();
      return ((file && file.links) || []).find((entry) => entry.id === id) || {};
    }

    function patchLink(id, values) {
      store.setInteractionOptions(id, values);
      if (options.onLinksChanged) options.onLinksChanged();
      refresh();
    }

    function interactionRow(link) {
      const live = linkById(link.id);
      return el('div', { class: 'proto-row', dataset: { link: link.id } }, [
        el('div', { class: 'proto-line' }, [
          el('button', {
            class: 'proto-grip',
            type: 'button',
            'aria-label': 'Drag to reorder',
            onpointerdown: (event) => startInteractionDrag(event, link.id),
          }, [icon('more', 13)]),
          selectField(
            `trigger-${link.id}`,
            TRIGGERS,
            live.trigger || 'click',
            (value) => patchLink(link.id, { trigger: value }),
          ),
          selectField(
            `to-${link.id}`,
            interactionTargets.map((frame) => ({ label: frame.name, value: frame.id })),
            live.to,
            (value) => {
              if (!value) return;
              store.setInteractionTarget(link.id, value);
              if (options.onLinksChanged) options.onLinksChanged();
              refresh();
            },
          ),
          iconButton('trash', {
            title: 'Remove interaction',
            size: 14,
            onClick: () => {
              store.removeInteraction(link.id);
              if (options.onLinksChanged) options.onLinksChanged();
              refresh();
            },
          }),
        ]),
        el('div', { class: 'proto-line' }, [
          selectField(
            `transition-${link.id}`,
            TRANSITIONS,
            live.transition || 'instant',
            (value) => patchLink(link.id, { transition: value }),
          ),
          num(
            `duration-${link.id}`,
            'Sec',
            () => Number((linkById(link.id).duration || 0.3).toFixed(1)),
            (value, commit) => {
              const patch = { duration: Math.min(2, Math.max(0.1, value)) };
              if (commit) patchLink(link.id, patch);
              else store.setInteractionOptions(link.id, patch, { live: true });
            },
            { step: 0.1, min: 0.1, max: 2 },
          ),
          selectField(
            `easing-${link.id}`,
            EASINGS,
            live.easing || 'ease-out',
            (value) => patchLink(link.id, { easing: value }),
          ),
        ]),
        live.trigger === 'delay'
          ? el('div', { class: 'proto-line' }, [
              el('span', { class: 'insp-label', text: 'Delay' }),
              num(
                `delay-${link.id}`,
                'Sec',
                () => Number((linkById(link.id).delay || 0.6).toFixed(1)),
                (value, commit) => {
                  const patch = { delay: Math.min(10, Math.max(0.1, value)) };
                  if (commit) patchLink(link.id, patch);
                  else store.setInteractionOptions(link.id, patch, { live: true });
                },
                { step: 0.1, min: 0.1, max: 10 },
              ),
            ])
          : null,
        el('div', { class: 'proto-line' }, [
          selectField(
            `open-${link.id}`,
            [
              { label: 'Replace frame', value: 'replace' },
              { label: 'Open as overlay', value: 'overlay' },
            ],
            live.overlay ? 'overlay' : 'replace',
            (value) => patchLink(link.id, { overlay: value === 'overlay' }),
          ),
          live.overlay
            ? selectField(
                `place-${link.id}`,
                OVERLAY_POSITIONS,
                live.position || 'center',
                (value) => patchLink(link.id, { position: value }),
              )
            : null,
          live.overlay
            ? toggle(
                `dim-${link.id}`,
                live.dim !== false,
                (value) => patchLink(link.id, { dim: value }),
                'Dim',
              )
            : null,
        ]),
      ]);
    }

    function startInteractionDrag(event, linkId) {
      event.preventDefault();
      protoDrag.id = linkId;
      window.addEventListener('pointermove', onInteractionDrag);
      window.addEventListener('pointerup', endInteractionDrag, { once: true });
    }

    function onInteractionDrag(event) {
      if (!protoDrag.id) return;
      const rows = [...container.querySelectorAll('.proto-row')];
      const dragged = rows.find((node) => node.dataset.link === protoDrag.id);
      if (!dragged) return;
      for (const node of rows) {
        if (node === dragged) continue;
        const rect = node.getBoundingClientRect();
        if (event.clientY < rect.top || event.clientY > rect.bottom) continue;
        const after = event.clientY > rect.top + rect.height / 2;
        if (after) dragged.parentElement.insertBefore(dragged, node.nextSibling);
        else dragged.parentElement.insertBefore(dragged, node);
        break;
      }
    }

    function endInteractionDrag() {
      window.removeEventListener('pointermove', onInteractionDrag);
      const draggedId = protoDrag.id;
      protoDrag.id = null;
      if (!draggedId || !frameLayer) return;
      const order = [...container.querySelectorAll('.proto-row')].map((node) => node.dataset.link);
      store.setInteractionOrder(frameLayer.id, order);
      if (options.onLinksChanged) options.onLinksChanged();
      refresh();
    }

    /* ---- export */
    const exportTargets = layers.length ? layers : (frames[0] ? [frames[0]] : []);
    const exportSingle = exportTargets.length === 1 ? exportTargets[0] : null;
    const exportScale = (file.exportSettings || {}).scale || 2;
    const exportFormat = (file.exportSettings || {}).format || 'png';
    const exportTitle = exportSingle
      ? exportSingle.type === 'frame'
        ? 'Export frame'
        : `Export ${exportSingle.name}`
      : `Export ${exportTargets.length} layers`;
    const exportSection = exportTargets.length
      ? section('Export', [
          row(
            el('div', { class: 'seg' }, [1, 2, 3].map((scale) =>
              el('button', {
                class: `seg-btn ${exportScale === scale ? 'is-active' : ''}`,
                type: 'button',
                text: `${scale}×`,
                onclick: () => {
                  store.setExportSettings({ scale });
                  refresh();
                },
              }),
            )),
            el('div', { class: 'seg' }, ['png', 'jpeg', 'pdf'].map((format) =>
              el('button', {
                class: `seg-btn ${exportFormat === format ? 'is-active' : ''}`,
                type: 'button',
                text: format.toUpperCase(),
                onclick: () => {
                  store.setExportSettings({ format });
                  refresh();
                },
              }),
            )),
          ),
          el('button', {
            class: 'btn primary wide',
            type: 'button',
            text: exportTitle,
            onclick: async () => {
              const picks = store.activeFile().exportSettings || {};
              const scale = picks.scale || 2;
              const format = picks.format || 'png';
              const wholeFrame = exportSingle && exportSingle.type === 'frame' && format !== 'pdf';
              const result = wholeFrame
                ? await exportFrameBlob(file, page, exportSingle, { scale, format })
                : await exportSelectionBlob(file, page, exportTargets, { scale, format });
              if (!result) {
                toast('Nothing to export');
                return;
              }
              await shareOrDownload(result.blob, result.name);
              toast(`Exported ${result.width} × ${result.height} ${format.toUpperCase()}`);
            },
          }),
          el('button', {
            class: 'btn subtle wide',
            type: 'button',
            text: 'Export page as PDF',
            onclick: async () => {
              const result = await exportPagePDFBlob(file, page, { scale: 2 });
              await shareOrDownload(result.blob, result.name);
              toast(`Exported ${result.pageCount} page PDF · ${formatBytes(result.blob.size)}`);
            },
          }),
        ])
      : null;

    /* ---- styles */
    const styles = file.styles || [];
    const stylesSection = section(
      'Styles',
      [
        el('div', { class: 'style-row' },
          styles.map((style) =>
            el('button', {
              class: 'style-chip',
              type: 'button',
              title: `Apply ${style.name}`,
              onclick: () => store.applyStyle(style.id),
              oncontextmenu: (event) => {
                event.preventDefault();
                store.deleteStyle(style.id);
              },
            }, [
              el('span', {
                class: `style-dot ${style.type === 'text' ? 'is-text' : ''}`,
                style: style.type === 'color' ? { background: style.color } : {},
              }, style.type === 'text' ? [icon('text', 12)] : []),
              el('span', { text: style.name }),
            ]),
          ),
        ),
        el('div', { class: 'insp-iconrow' }, [
          one
            ? el('button', {
                class: 'btn subtle',
                type: 'button',
                text: 'Save fill',
                onclick: async () => {
                  const name = await promptDialog({ title: 'Save colour style', label: 'Name', value: 'Brand' });
                  if (!name) return;
                  store.addStyle({ name, type: 'color', color: one.fill.color || '#7b61ff' });
                  refresh();
                },
              })
            : null,
          texty
            ? el('button', {
                class: 'btn subtle',
                type: 'button',
                text: 'Save text',
                onclick: async () => {
                  const name = await promptDialog({ title: 'Save text style', label: 'Name', value: 'Heading' });
                  if (!name) return;
                  const { content, ...textStyle } = texty.text;
                  store.addStyle({ name, type: 'text', text: textStyle });
                  refresh();
                },
              })
            : null,
        ]),
        styles.length ? el('p', { class: 'insp-note', text: 'Tap to apply · long-press to remove' }) : null,
      ],
    );

    for (const part of [
      alignSection,
      section('Position', positionRows),
      fillSection,
      strokeSection,
      effectsSection,
      typeSection,
      autoSection,
      protoSection,
      exportSection,
      stylesSection,
    ]) {
      if (part) container.append(part);
    }

    if (layers.length === 1) {
      container.append(
        el('button', {
          class: 'btn danger wide',
          type: 'button',
          text: 'Delete layer',
          onclick: () => store.deleteSelection(),
        }),
      );
    }
  }

  /* ------------------------------------------------------------- empty state */

  function buildEmptyState(file, page) {
    const presets = Model.FRAME_PRESETS.map((preset) =>
      el('button', {
        class: 'preset',
        type: 'button',
        onclick: () => {
          store.addLayer(
            Model.makeLayer('frame', {
              name: preset.name,
              x: 0,
              y: 0,
              w: preset.w,
              h: preset.h,
              fill: { type: 'solid', color: '#ffffff' },
            }),
          );
        },
      }, [
        el('strong', { text: preset.name }),
        el('span', { text: `${preset.w} × ${preset.h}` }),
      ]),
    );

    container.append(
      el('div', { class: 'insp-title' }, [el('span', { text: page.name })]),
      section('Frames', [el('div', { class: 'preset-grid' }, presets)]),
      section('Canvas', [
        el('div', { class: 'insp-row between' }, [
          label('Background'),
          colorControl('canvasBg', () => store.activeFile().canvas.background || '#ffffff', (value, commit) => {
            if (commit) store.setCanvasBackground(value);
            else liveEdit('Canvas background', () => {
              const active = store.activeFile();
              active.canvas.background = value;
              store.touch();
            });
          }),
        ]),
        toggle('grid', !!store.state.settings.showGrid, (value) => store.updateSettings({ showGrid: value }), 'Pixel grid'),
        toggle('snap', !!store.state.settings.snapLayers, (value) => store.updateSettings({ snapLayers: value }), 'Snapping'),
        toggle('rulers', !!store.state.settings.showRulers, (value) => store.updateSettings({ showRulers: value }), 'Rulers'),
        (file.guides || []).length
          ? el('button', {
              class: 'btn ghost wide',
              type: 'button',
              text: `Clear ${file.guides.length} guide${file.guides.length === 1 ? '' : 's'}`,
              onclick: () => store.commit('Clear guides', () => {
                store.activeFile().guides = [];
              }),
            })
          : el('p', { class: 'insp-note', text: 'With rulers on, drag from a ruler to drop a guide.' }),
      ]),
      section('Pages', [
        el('p', {
          class: 'insp-note',
          text: `${file.pages.length} page${file.pages.length === 1 ? '' : 's'} · ${
            Model.flatten(page.layers).length
          } layer${Model.flatten(page.layers).length === 1 ? '' : 's'} on this page`,
        }),
        el('button', {
          class: 'btn subtle wide',
          type: 'button',
          text: 'Add page',
          onclick: () => store.addPage(),
        }),
      ]),
    );
  }

  async function chooseImageFill() {
    const image = await pickImage();
    if (!image) return;
    const file = store.activeFile();
    if (!file) return;
    const imageId = store.storeImage(file, image.dataUrl);
    store.changeLayers('Image fill', [...store.state.selection], {
      fill: { type: 'image', imageId, imageMode: 'fill', imageScale: 1, imageX: 0, imageY: 0 },
    });
    refresh();
  }

  refresh();
  return { refresh, flushGesture };
}

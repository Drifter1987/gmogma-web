# gmogma

A design and whiteboard tool that runs entirely in the browser. Frames, shapes,
text, gradients, image fills, sticky-note boards, prototype links, comments and
multi-page exports — no build step, no server, no account.

Everything is a plain ES module loaded straight from `index.html`. Open the
folder over HTTP and it runs; your files are kept in IndexedDB on the device.

## Features

**Home**

- Recents, Starred and Trash views, grid and list layouts, sorting by edited,
  name or created date.
- Search across file names *and* the text inside every layer.
- Live thumbnails rendered from the design itself; rename, duplicate, star,
  trash, restore and delete from a long-press menu.
- Trash holds deleted files until you restore one or empty the whole of it.
- Two kinds of file: **Design** and **Board**.

**Editor**

- Infinite canvas: wheel or trackpad to scroll, ⌘-scroll or pinch to zoom,
  space-drag to pan, `0` to fit.
- Frames, rectangles, ellipses, lines, arrows, stars and polygons, drawn by
  dragging; text with inline editing on the canvas; photos placed from the
  photo picker; sticky notes, freehand pen strokes and connector arrows on
  boards.
- Move, resize from the corners, rotate from the handle, flip horizontally or
  vertically. Snapping to layer edges, frame edges and guides with coral
  guidelines, and to whole points, each kind switched on or off in Settings.
- Multi-select by marquee or shift-click, group and ungroup, align, distribute,
  and tidy a selection into a grid.
- Layers panel: pages (add, rename, duplicate, delete, reorder) and a nested
  layer tree with drag reordering, locking and visibility.
- Inspector: position, size, rotation and corner radius; solid, gradient and
  image fills with crop and mode; strokes with solid or dashed styles and
  round or square caps; drop shadows and layer blur; typography with family,
  weight, size, line height, tracking and three sizing modes; auto layout for
  frames; prototype interactions — several per frame, reordered by dragging,
  each with a click, drag or delayed trigger and a dissolve, slide, push or
  move-in transition; export controls; reusable colour and text styles.
- A shared colour palette: colours saved and named in Settings, then applied to
  the selection from the inspector of any file.
- Undo and redo across every action, coalesced so one drag is one step.
- Copy, cut, paste and duplicate, plus z-order commands.
- Pixel grid past 400 %, rulers, and guides dragged out from them (saved with
  the file).
- Comments: numbered pins, threads with replies, resolve and reopen.
- Version history: automatic versions plus named ones you save yourself, with
  previews and restore.
- Present mode: full-screen frames, tap, drag or wait to advance along an
  interaction with its own transition, a frame opened as an overlay at a chosen
  position over the one underneath (or a scrimmed tap outside closing it),
  two-finger tap or ← to go back.

**Export**

- Any frame as PNG or JPEG at 1×, 2× or 3×, through the browser share sheet or
  a download.
- Any selection — shapes, groups, notes or a mix — as PNG, JPEG or a single-page
  PDF, rendered at its own bounds and cut to its edges.
- Every frame on a page as a single multi-page PDF.
- Several layers at once: pick them in a sheet with one scale and format for
  the lot, then share them together or save each of them.

## Getting started

The app is static, but ES modules need to be served over HTTP rather than
opened as a `file://` URL:

```bash
# any static file server works
python3 -m http.server 8000
# then open http://localhost:8000
```

Deploying is a matter of copying the folder to any static host — GitHub Pages,
Netlify, Vercel, S3 — with no build step or configuration.

## Project layout

```
index.html            App shell: one mount point, one module entry
css/styles.css        Design tokens and every component style
js/
  main.js             Boot and view routing (Home ⇄ Editor)
  core/
    utils.js          Ids, cloning, debouncing, formatting
    model.js          Files, pages, layers, defaults and tree helpers
    geometry.js       Transforms, hit testing, snapping, align and distribute
    text.js           Measurement, wrapping and auto-sizing
    render.js         One renderer for the editor, thumbnails and exports
    export.js         PNG, JPEG, PDF and the share/download path
  state/
    store.js          The single source of truth: documents, selection, history
    persistence.js    IndexedDB storage with a localStorage fallback
  ui/
    dom.js            Element builder, icons, sheets, menus, toasts
    home.js           Recents screen
    editor.js         Editor shell, keyboard shortcuts and file menu
    canvas.js         Viewport, pointer interactions and drawing tools
    layers.js         Pages and layers panel
    inspector.js      Properties panel
    dialogs.js        Settings, shortcuts, versions, find, comments
    present.js        Present mode
    media.js          Photo picking and downscaling
```

The renderer is shared deliberately: the canvas you edit, the thumbnail on
Home and the exported PNG all go through `core/render.js`, so what you see is
what you export.

## How the model works

A file is plain JSON:

```
file
├── canvas        { width, height, background }
├── pages[]       { id, name, layers[] }
├── images        { id: dataUrl }         (image fills, downscaled on import)
├── styles[]      colour and text styles
├── guides[]      ruler guides
├── links[]       prototype interactions with trigger and transition
├── comments[]    pins with message threads
└── versions[]    snapshots, capped at 30
```

Layers hold absolute page coordinates and a `children` array for frames and
groups, which keeps every transform — move, resize, rotate, flip, align — a
straightforward operation on boxes in one coordinate space. Undo stores whole
document snapshots, which is cheap at this scale and never loses a detail.

## Keyboard shortcuts

| Action | Keys |
| --- | --- |
| Undo / Redo | ⌘Z / ⇧⌘Z |
| Copy / Cut / Paste | ⌘C / ⌘X / ⌘V |
| Duplicate | ⌘D |
| Select all | ⌘A |
| Group / Ungroup | ⌘G / ⇧⌘G |
| Bring forward / Send backward | ⌘] / ⌘[ |
| Bring to front / Send to back | ⇧⌘] / ⇧⌘[ |
| Nudge | arrows (⇧ for ×10) |
| Pan / Zoom / Fit | Space-drag / + − / 0 |
| Tools | V F R O T L A S P C I |

## Data and privacy

Everything stays on the device. Files are written to IndexedDB as you edit,
images are downscaled to at most 1600 px on import, and nothing is uploaded
anywhere. Clearing site data removes the files with it.

## Browser support

Current Chrome, Safari and Firefox. It is built for both touch and pointer:
pinch and long-press on a phone, wheel and right-click on a desktop.

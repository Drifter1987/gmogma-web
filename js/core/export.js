/**
 * Exporting: PNG, JPEG and multi-page PDF. The PDF writer is deliberately tiny
 * — it embeds one JPEG per page, which is all a design export needs.
 */
import { renderFrameToCanvas, renderSelectionToCanvas, selectionBox } from './render.js';
import { base64ToBytes } from './utils.js';

function safeName(value) {
  return String(value || 'export')
    .trim()
    .replace(/[^\w\-. ]+/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 60) || 'export';
}

export function collectFrames(page, file) {
  const frames = (page.layers || []).filter((layer) => layer.type === 'frame' && layer.visible);
  if (frames.length) return frames;
  return [
    {
      id: 'artboard',
      type: 'frame',
      name: 'Canvas',
      x: 0,
      y: 0,
      w: file.canvas.width,
      h: file.canvas.height,
      rotation: 0,
      flipX: false,
      flipY: false,
      opacity: 1,
      visible: true,
      locked: false,
      radius: 0,
      fill: { type: 'solid', color: file.canvas.background },
      stroke: { enabled: false },
      shadow: { enabled: false },
      blur: 0,
      children: (page.layers || []).filter((l) => l.type !== 'frame'),
    },
  ];
}

export async function exportFrameBlob(file, page, frame, options = {}) {
  const scale = options.scale || 2;
  const format = options.format || 'png';
  const canvas = renderFrameToCanvas(file, page, frame, scale);
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.92));
  const name = `${safeName(file.name)}-${safeName(frame.name)}.${format === 'jpeg' ? 'jpg' : 'png'}`;
  return { blob, name, width: canvas.width, height: canvas.height };
}

/**
 * Any selection — shapes, groups, notes or a mix — as one image cut to its own
 * edges, or as a single-page PDF of that image at its own size.
 */
export async function exportSelectionBlob(file, page, layers, options = {}) {
  const scale = options.scale || 2;
  const format = options.format || 'png';
  const target = selectionBox(page, layers);
  if (!target) return null;

  const canvas = renderSelectionToCanvas(file, page, layers, scale);
  if (!canvas) return null;

  const base = `${safeName(file.name)}-${safeName(target.label)}`;

  if (format === 'pdf') {
    const blob = pdfFromPages([
      {
        width: Math.max(1, target.box.w),
        height: Math.max(1, target.box.h),
        pixelWidth: canvas.width,
        pixelHeight: canvas.height,
        image: encodeJpeg(canvas),
      },
    ]);
    return {
      blob,
      name: `${base}.pdf`,
      width: Math.round(target.box.w),
      height: Math.round(target.box.h),
    };
  }

  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.92));
  return {
    blob,
    name: `${base}.${format === 'jpeg' ? 'jpg' : 'png'}`,
    width: canvas.width,
    height: canvas.height,
  };
}

/* ----------------------------------------------------------------------- PDF */

function encodeJpeg(canvas) {
  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
  const base64 = dataUrl.split(',')[1] || '';
  return base64ToBytes(base64);
}

function pdfFromPages(pages) {
  const encoder = new TextEncoder();
  const chunks = [];
  let cursor = 0;
  const offsets = {};

  const write = (data) => {
    const bytes = typeof data === 'string' ? encoder.encode(data) : data;
    chunks.push(bytes);
    cursor += bytes.length;
  };
  const startObject = (num) => {
    offsets[num] = cursor;
    write(`${num} 0 obj\n`);
  };
  const endObject = () => write('endobj\n');

  write('%PDF-1.4\n');
  write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  startObject(1);
  write('<< /Type /Catalog /Pages 2 0 R >>\n');
  endObject();

  const kids = pages.map((_, index) => `${3 + index * 3} 0 R`).join(' ');
  startObject(2);
  write(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\n`);
  endObject();

  pages.forEach((page, index) => {
    const pageNum = 3 + index * 3;
    const contentNum = pageNum + 1;
    const imageNum = pageNum + 2;

    startObject(pageNum);
    write(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width.toFixed(2)} ${page.height.toFixed(2)}] ` +
        `/Resources << /XObject << /Im0 ${imageNum} 0 R >> >> /Contents ${contentNum} 0 R >>\n`,
    );
    endObject();

    const stream = `q\n${page.width.toFixed(2)} 0 0 ${page.height.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
    startObject(contentNum);
    write(`<< /Length ${encoder.encode(stream).length} >>\nstream\n`);
    write(stream);
    write('endstream\n');
    endObject();

    startObject(imageNum);
    write(
      `<< /Type /XObject /Subtype /Image /Width ${page.pixelWidth} /Height ${page.pixelHeight} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.image.length} >>\nstream\n`,
    );
    write(page.image);
    write('\nendstream\n');
    endObject();
  });

  const totalObjects = 2 + pages.length * 3;
  const xrefOffset = cursor;
  let xref = `xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`;
  for (let num = 1; num <= totalObjects; num += 1) {
    xref += `${String(offsets[num] || 0).padStart(10, '0')} 00000 n \n`;
  }
  write(xref);
  write(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return new Blob(chunks, { type: 'application/pdf' });
}

export async function exportPagePDFBlob(file, page, options = {}) {
  const scale = options.scale || 2;
  const frames = collectFrames(page, file);
  const pages = frames.map((frame) => {
    const canvas = renderFrameToCanvas(file, page, frame, scale);
    return {
      width: frame.w,
      height: frame.h,
      pixelWidth: canvas.width,
      pixelHeight: canvas.height,
      image: encodeJpeg(canvas),
    };
  });
  const blob = pdfFromPages(pages);
  const name = `${safeName(file.name)}-${safeName(page.name)}.pdf`;
  return { blob, name, pageCount: pages.length };
}

/* ------------------------------------------------------------------- sharing */

export async function shareOrDownload(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}

/** Hand several files over at once, or save each of them in turn. */
export async function shareFiles(files) {
  if (!files.length) return 'none';
  if (navigator.canShare && navigator.canShare({ files })) {
    try {
      await navigator.share({ files });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
    }
  }
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = file.name;
    anchor.rel = 'noopener';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return 'downloaded';
}

/** Copy the selected frame as a PNG to the clipboard, when the browser allows it. */
export async function copyFrameToClipboard(file, page, frame, scale = 2) {
  const canvas = renderFrameToCanvas(file, page, frame, scale);
  if (!navigator.clipboard || !window.ClipboardItem) return false;
  try {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch (err) {
    return false;
  }
}

/**
 * Text measurement, wrapping and auto-sizing. One shared measuring context is
 * enough — nothing here touches the visible canvas.
 */
const measureCanvas = document.createElement('canvas');
const measureCtx = measureCanvas.getContext('2d');

export function fontOf(layer) {
  const t = layer.text;
  const style = t.italic ? 'italic ' : '';
  return `${style}${t.fontWeight || 400} ${t.fontSize || 16}px ${t.fontFamily}`;
}

export function measureString(layer, str) {
  const t = layer.text;
  measureCtx.font = fontOf(layer);
  const width = measureCtx.measureText(str).width;
  const spacing = t.letterSpacing || 0;
  return width + (spacing && str.length > 1 ? spacing * (str.length - 1) : 0);
}

export function textPadding(layer) {
  return layer.type === 'sticky' ? 16 : 0;
}

export function lineHeightOf(layer) {
  return (layer.text.fontSize || 16) * (layer.text.lineHeight || 1.4);
}

/** Break a string into lines that fit `maxWidth`. */
export function wrapText(layer, maxWidth) {
  const content = String(layer.text.content == null ? '' : layer.text.content);
  const paragraphs = content.split('\n');
  if (!maxWidth || !Number.isFinite(maxWidth) || maxWidth <= 0) return paragraphs;

  const lines = [];
  for (const paragraph of paragraphs) {
    if (paragraph === '') {
      lines.push('');
      continue;
    }
    const words = paragraph.split(' ');
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (!current || measureString(layer, candidate) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    lines.push(current);
  }
  return lines;
}

export function textLines(layer) {
  const pad = textPadding(layer);
  const sizing = layer.text.sizing;
  const maxWidth = sizing === 'auto-width' ? Infinity : Math.max(8, layer.w - pad * 2);
  return wrapText(layer, maxWidth);
}

export function textBlockHeight(layer) {
  return textLines(layer).length * lineHeightOf(layer);
}

/** Resize a text layer so an auto-width or auto-height frame hugs its content. */
export function fitTextLayer(layer) {
  if (!layer || layer.type !== 'text') return layer;
  const sizing = layer.text.sizing;
  if (sizing === 'auto-width') {
    const lines = wrapText(layer, Infinity);
    const widest = lines.reduce((max, line) => Math.max(max, measureString(layer, line)), 8);
    layer.w = Math.ceil(widest) + 2;
    layer.h = Math.max(lineHeightOf(layer), lines.length * lineHeightOf(layer));
  } else if (sizing === 'auto-height') {
    layer.h = Math.max(lineHeightOf(layer), textBlockHeight(layer));
  }
  return layer;
}

/** Where each line is drawn inside the layer box. */
export function textLayout(layer) {
  const lines = textLines(layer);
  const pad = textPadding(layer);
  const align = layer.text.align || 'left';
  const innerWidth = layer.w - pad * 2;
  return lines.map((line, index) => {
    let x = layer.x + pad;
    if (align === 'center') x = layer.x + pad + (innerWidth - measureString(layer, line)) / 2;
    else if (align === 'right') x = layer.x + pad + (innerWidth - measureString(layer, line));
    return { text: line, x, y: layer.y + pad + index * lineHeightOf(layer) };
  });
}

/**
 * Photo picking. Files are read, downscaled and returned as data URLs so a
 * design stays self-contained when it is saved or exported.
 */
const MAX_EDGE = 1600;

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function imageSize(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = dataUrl;
  });
}

export function shrinkDataUrl(dataUrl, maxEdge = MAX_EDGE) {
  return new Promise(async (resolve) => {
    const size = await imageSize(dataUrl);
    if (!size.width || (size.width <= maxEdge && size.height <= maxEdge)) {
      resolve(dataUrl);
      return;
    }
    const scale = Math.min(maxEdge / size.width, maxEdge / size.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(size.width * scale);
    canvas.height = Math.round(size.height * scale);
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/** Open the system photo picker and return a ready-to-store image. */
export function pickImage() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    document.body.append(input);

    const cleanup = () => {
      input.remove();
    };

    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      if (!file) {
        cleanup();
        resolve(null);
        return;
      }
      try {
        const raw = await readFile(file);
        const dataUrl = await shrinkDataUrl(raw);
        const size = await imageSize(dataUrl);
        cleanup();
        resolve({ dataUrl, width: size.width, height: size.height, name: file.name });
      } catch (err) {
        cleanup();
        resolve(null);
      }
    });

    input.addEventListener('cancel', () => {
      cleanup();
      resolve(null);
    });

    input.click();
  });
}

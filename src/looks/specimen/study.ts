import type { Recognized } from './recognize.ts';

const LONG_SIDE = 800; // px: shapes are recognized in a copy of the photo this big

const known = new WeakMap<ImageBitmap, Promise<Recognized>>();

/** The shapes in a photo. Worked out once per photo, off the main thread. */
export function study(photo: ImageBitmap): Promise<Recognized> {
  let found = known.get(photo);
  if (!found) {
    found = findShapes(photo);
    known.set(photo, found);
    found.catch(() => known.delete(photo));
  }
  return found;
}

async function findShapes(photo: ImageBitmap): Promise<Recognized> {
  const scale = LONG_SIDE / Math.max(photo.width, photo.height);
  const width = 2 * Math.max(16, Math.round(photo.width * scale / 2)), height = 2 * Math.max(16, Math.round(photo.height * scale / 2));
  const small = await createImageBitmap(photo, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
  const ctx = new OffscreenCanvas(width, height).getContext('2d')!;
  ctx.drawImage(small, 0, 0);
  small.close();
  const pixels = ctx.getImageData(0, 0, width, height);

  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = e => resolve(e.data);
      worker.onerror = e => reject(new Error(`Could not recognize shapes: ${e.message || 'the worker failed'}`));
      worker.postMessage(pixels, [pixels.data.buffer]);
    });
  } finally {
    worker.terminate();
  }
}

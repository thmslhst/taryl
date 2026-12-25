import { recognize } from './recognize.ts';

self.onmessage = ({ data }: MessageEvent<ImageData>) => {
  const found = recognize(data.data, data.width, data.height);
  self.postMessage(found, { transfer: found.shapes.map(s => s.mask.buffer) });
};

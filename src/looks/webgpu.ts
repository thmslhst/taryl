// Helpers for the looks drawn with WebGPU.

/** '#rrggbb' as three values from 0 to 1 */
export const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

/** The photo at full size, with smaller versions so that it stays smooth when shown smaller. */
export async function uploadPhoto(device: GPUDevice, photo: ImageBitmap): Promise<GPUTexture> {
  const fit = Math.min(1, device.limits.maxTextureDimension2D / Math.max(photo.width, photo.height));
  const width = Math.floor(photo.width * fit), height = Math.floor(photo.height * fit);
  const texture = device.createTexture({
    size: [width, height], format: 'rgba8unorm', mipLevelCount: 1 + Math.floor(Math.log2(Math.max(width, height))),
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  let level = photo;
  for (let mipLevel = 0; mipLevel < texture.mipLevelCount; mipLevel++) {
    const size = { width: Math.max(1, width >> mipLevel), height: Math.max(1, height >> mipLevel) };
    const next = await createImageBitmap(level, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' });
    if (level !== photo) level.close();
    level = next;
    device.queue.copyExternalImageToTexture({ source: level }, { texture, mipLevel }, size);
  }
  level.close();
  return texture;
}

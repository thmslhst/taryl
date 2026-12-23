let current: Promise<GPUDevice> | null = null;

/** The WebGPU device, shared by every look that needs one. A new one is made if it was lost. */
export function gpuDevice(): Promise<GPUDevice> {
  if (current) return current;
  const asked = current = requestDevice();
  const forget = () => { if (current === asked) current = null; };
  asked.then(device => device.lost.then(forget), forget);
  return asked;
}

async function requestDevice() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('This look needs WebGPU, which this browser doesn’t offer');
  // the default limit is 8192 px, which panoramas exceed
  return adapter.requestDevice({ requiredLimits: { maxTextureDimension2D: adapter.limits.maxTextureDimension2D } });
}

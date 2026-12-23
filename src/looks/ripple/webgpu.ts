import { REEL, type Stage } from '../../core/stage.ts';
import type { RenderEnv, Renderer } from '../look.ts';
import { rgb, uploadPhoto } from '../webgpu.ts';
import type { RippleParams, rippleParams } from './params.ts';
import type { RipplePlan, Wave } from './plan.ts';
import code from './ripple.wgsl?raw';

const SETTINGS_BYTES = 96; // struct Settings in the shader

export async function createRenderer({ photo, gpu }: RenderEnv): Promise<Renderer<typeof rippleParams, RipplePlan>> {
  const device = await gpu();
  const canvas = new OffscreenCanvas(REEL.width, REEL.height), ctx = canvas.getContext('webgpu')!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  const module = device.createShaderModule({ code });
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto', vertex: { module }, fragment: { module, targets: [{ format }] },
  });
  const texture = await uploadPhoto(device, photo);
  const sampler = device.createSampler({
    addressModeU: 'mirror-repeat', addressModeV: 'mirror-repeat',
    magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 4,
  });
  const settingsBuffer = device.createBuffer({ size: SETTINGS_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const settings = new ArrayBuffer(SETTINGS_BYTES), floats = new Float32Array(settings), ints = new Uint32Array(settings);

  let wavesBuffer: GPUBuffer | null = null, bindings: GPUBindGroup;
  let waves: Wave[] = [], stage: Stage;
  let first = 0, end = 0; // the waves alive are waves[first] to waves[end - 1]

  return {
    canvas,
    reset(plan: RipplePlan, newStage: Stage) {
      stage = newStage; first = end = 0;
      if (plan.waves === waves && wavesBuffer) return; // same plan, already uploaded
      waves = plan.waves;
      wavesBuffer?.destroy();
      wavesBuffer = device.createBuffer({ size: 16 * Math.max(1, waves.length), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(wavesBuffer, 0, new Float32Array(waves.flatMap(w => [w.x, w.y, w.t, w.vel])));
      bindings = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [settingsBuffer, wavesBuffer, texture.createView(), sampler].map((resource, binding) => ({ binding, resource })),
      });
    },
    frame(t: number, params: RippleParams) {
      while (end < waves.length && waves[end].t <= t) end++;
      while (first < end && waves[first].t <= t - params.life) first++;

      const P = stage.photo, far = 1e6, mirror = params.around === 'mirror';
      floats.set([P.x, P.y, P.w, P.h], 0);
      // where the photo reaches the edge of the reel, or is mirrored, there is no background to show
      floats.set([
        mirror || P.x <= 0 ? -far : P.x, mirror || P.y <= 0 ? -far : P.y,
        mirror || P.x + P.w >= stage.width ? far : P.x + P.w, mirror || P.y + P.h >= stage.height ? far : P.y + P.h,
      ], 4);
      floats.set([...rgb(stage.background), 1], 8);
      floats.set([t, params.height, params.length, params.speed, params.life, params.velHeight, params.shine], 12);
      ints.set([first, end], 19);
      device.queue.writeBuffer(settingsBuffer, 0, settings);

      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindings);
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    dispose() {
      texture.destroy(); settingsBuffer.destroy(); wavesBuffer?.destroy();
      ctx.unconfigure();
    },
  };
}

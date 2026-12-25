import { REEL, type Stage } from '../../core/stage.ts';
import type { RenderEnv, Renderer } from '../look.ts';
import { rgb, uploadPhoto } from '../webgpu.ts';
import type { SpecimenParams, specimenParams } from './params.ts';
import type { SpecimenPlan } from './plan.ts';
import { boxBlur, signedDistance } from './raster.ts';
import type { Shape } from './recognize.ts';
import code from './specimen.wgsl?raw';

const SETTINGS_FLOATS = 8, COPY_FLOATS = 12, SHAPE_FLOATS = 6; // structs in the shader

export async function createRenderer({ photo, gpu }: RenderEnv): Promise<Renderer<typeof specimenParams, SpecimenPlan>> {
  const device = await gpu();
  const canvas = new OffscreenCanvas(REEL.width, REEL.height), ctx = canvas.getContext('webgpu')!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  const module = device.createShaderModule({ code });
  const visibility = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const list = { visibility, buffer: { type: 'read-only-storage' as const } };
  const groupLayout = device.createBindGroupLayout({
    entries: [
      { visibility, buffer: {} }, list, list,
      { visibility, texture: {} }, { visibility, texture: { viewDimension: '2d-array' as const } }, { visibility, sampler: {} },
    ].map((entry, binding) => ({ binding, ...entry })),
  });
  const layOver = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const;
  const pipeline = await device.createRenderPipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [groupLayout] }),
    vertex: { module, entryPoint: 'copyVertex' },
    fragment: { module, entryPoint: 'copyFragment', targets: [{ format, blend: { color: layOver, alpha: layOver } }] },
  });

  const texture = await uploadPhoto(device, photo);
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 4 });
  const storage = (floats: number) =>
    device.createBuffer({ size: 4 * floats, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const settingsBuffer = device.createBuffer({ size: 4 * SETTINGS_FLOATS, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const settings = new Float32Array(SETTINGS_FLOATS);

  let plan: SpecimenPlan | null = null, stage: Stage, bindings: GPUBindGroup;
  let copiesBuffer: GPUBuffer | null = null, shapesBuffer: GPUBuffer | null = null, distances: GPUTexture | null = null;
  let first = 0, end = 0; // the copies alive are copies[first] to copies[end - 1]
  const fields = new WeakMap<Shape, Float16Array<ArrayBuffer>>();

  /** How far each pixel of the photo is from the edge of a shape; the photo's width is 1. */
  function fieldOf(shape: Shape, width: number, height: number) {
    let field = fields.get(shape);
    if (!field) {
      const smooth = boxBlur(signedDistance(shape.mask, width, height), width, height, 1); // or the pixels of the mask show
      field = Float16Array.from(smooth, d => d / width);
      fields.set(shape, field);
    }
    return field;
  }

  function upload(next: SpecimenPlan) {
    const { shapes, copies, width, height } = next;
    copiesBuffer?.destroy(); shapesBuffer?.destroy();
    copiesBuffer = storage(COPY_FLOATS * Math.max(1, copies.length));
    const data = new ArrayBuffer(copiesBuffer.size), f = new Float32Array(data), u = new Uint32Array(data), stride = COPY_FLOATS;
    copies.forEach(({ from, to, t, end, vel, phase, shape }, i) => {
      f.set([from.x, from.y, from.scale, t, to.x, to.y, to.scale, end, vel, phase], i * stride);
      u[i * stride + 10] = shape;
    });
    device.queue.writeBuffer(copiesBuffer, 0, data);
    shapesBuffer = storage(SHAPE_FLOATS * Math.max(1, shapes.length));
    device.queue.writeBuffer(shapesBuffer, 0, new Float32Array(shapes.flatMap(s => [s.x, s.y, s.halfW, s.halfH, s.radius, 0])));

    const sameShapes = plan && distances && plan.shapes.length === shapes.length && plan.shapes.every((s, i) => s.shape === shapes[i].shape);
    if (!sameShapes) {
      distances?.destroy();
      distances = device.createTexture({
        size: [width, height, Math.max(1, shapes.length)], format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      shapes.forEach(({ shape }, layer) => device.queue.writeTexture(
        { texture: distances!, origin: [0, 0, layer] }, fieldOf(shape, width, height), { bytesPerRow: 2 * width }, [width, height]));
    }

    bindings = device.createBindGroup({
      layout: groupLayout,
      entries: [
        settingsBuffer, copiesBuffer, shapesBuffer,
        texture.createView(), distances!.createView({ dimension: '2d-array' }), sampler,
      ].map((resource, binding) => ({ binding, resource })),
    });
    plan = next;
  }

  return {
    canvas,
    reset(next: SpecimenPlan, newStage: Stage) {
      stage = newStage; first = end = 0;
      if (next !== plan) upload(next); // same plan: already there
    },
    frame(t: number, params: SpecimenParams) {
      const { copies } = plan!, P = stage.photo, [r, g, b] = rgb(stage.background);
      while (end < copies.length && copies[end].t <= t) end++;
      while (first < end && copies[first].end <= t) first++;
      settings.set([P.x, P.y, P.w, P.h, t, params.travel, params.life]);
      device.queue.writeBuffer(settingsBuffer, 0, settings);

      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', clearValue: [r, g, b, 1], storeOp: 'store' }],
      });
      pass.setBindGroup(0, bindings);
      pass.setPipeline(pipeline);
      if (end > first) pass.draw(6, end - first, 0, first);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    dispose() {
      for (const resource of [texture, distances, settingsBuffer, copiesBuffer, shapesBuffer]) resource?.destroy();
      ctx.unconfigure();
    },
  };
}

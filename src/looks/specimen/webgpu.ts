import { REEL, type Stage } from '../../core/stage.ts';
import type { RenderEnv, Renderer } from '../look.ts';
import { rgb, uploadPhoto } from '../webgpu.ts';
import { createMarks, FLOATS_PER_MARK, GLYPH, GLYPHS } from './marks.ts';
import type { SpecimenParams, specimenParams } from './params.ts';
import type { SpecimenPlan } from './plan.ts';
import { boxBlur, signedDistance } from './raster.ts';
import type { Shape } from './recognize.ts';
import code from './specimen.wgsl?raw';

const SETTINGS_BYTES = 128, COPY_FLOATS = 16, SHAPE_FLOATS = 6; // structs in the shader
const COPY_VERTICES = 6 * 32 * 32;
const RING_LIFE = 1.8; // seconds; also in the shader
const MAX_MARKS = 16384;
const WARPS: SpecimenParams['warpKind'][] = ['flow', 'twist', 'melt', 'bloom'];

export async function createRenderer({ photo, gpu }: RenderEnv): Promise<Renderer<typeof specimenParams, SpecimenPlan>> {
  const device = await gpu();
  const canvas = new OffscreenCanvas(REEL.width, REEL.height), ctx = canvas.getContext('webgpu')!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  const module = device.createShaderModule({ code });
  const visibility = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const list = { visibility, buffer: { type: 'read-only-storage' as const } }, picture = { visibility, texture: {} }, sampling = { visibility, sampler: {} };
  const groupLayout = device.createBindGroupLayout({
    entries: [
      { visibility, buffer: {} }, list, list, list,
      picture, { visibility, texture: { viewDimension: '2d-array' as const } }, picture, sampling, sampling,
    ].map((entry, binding) => ({ binding, ...entry })),
  });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [groupLayout] });
  const layOver = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const;
  const pipeline = (name: string, blend?: GPUBlendState) => device.createRenderPipelineAsync({
    layout, vertex: { module, entryPoint: `${name}Vertex` },
    fragment: { module, entryPoint: `${name}Fragment`, targets: [{ format, blend }] },
  });
  const blend = { color: layOver, alpha: layOver };
  const [back, copy, mark] = await Promise.all([pipeline('back'), pipeline('copy', blend), pipeline('mark', blend)]);

  const texture = await uploadPhoto(device, photo), letters = uploadLetters(device);
  const mirrored = device.createSampler({
    addressModeU: 'mirror-repeat', addressModeV: 'mirror-repeat',
    magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 4,
  });
  const clamped = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const storage = (floats: number) =>
    device.createBuffer({ size: 4 * floats, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const settingsBuffer = device.createBuffer({ size: SETTINGS_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const settings = new ArrayBuffer(SETTINGS_BYTES), floats = new Float32Array(settings), ints = new Uint32Array(settings);
  const marks = createMarks(MAX_MARKS), marksBuffer = storage(MAX_MARKS * FLOATS_PER_MARK);

  let plan: SpecimenPlan | null = null, stage: Stage, bindings: GPUBindGroup;
  let copiesBuffer: GPUBuffer | null = null, shapesBuffer: GPUBuffer | null = null, distances: GPUTexture | null = null;
  let outlines: Float32Array[] = [];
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
    const { shapes, others, copies, width, height } = next, P = stage.photo;
    copiesBuffer?.destroy(); shapesBuffer?.destroy();
    copiesBuffer = storage(COPY_FLOATS * Math.max(1, copies.length));
    const data = new ArrayBuffer(copiesBuffer.size), f = new Float32Array(data), u = new Uint32Array(data), stride = COPY_FLOATS;
    copies.forEach(({ from, to, t, end, vel, phase, shape }, i) => {
      f.set([from.x, from.y, from.scale, from.angle, to.x, to.y, to.scale, to.angle, t, end, vel, phase], i * stride);
      u[i * stride + 12] = shape;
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
    outlines = [...shapes.map(s => s.shape), ...others].map(s => s.outline.map((v, i) => i % 2 ? P.y + v * P.h : P.x + v * P.w));

    bindings = device.createBindGroup({
      layout: groupLayout,
      entries: [
        settingsBuffer, copiesBuffer, shapesBuffer, marksBuffer,
        texture.createView(), distances!.createView({ dimension: '2d-array' }), letters.createView(), mirrored, clamped,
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
      const { copies, shapes, start } = plan!;
      while (end < copies.length && copies[end].t <= t) end++;
      while (first < end && copies[first].end <= t) first++;
      let firstRing = end, pulse = 0;
      for (; firstRing > 0 && copies[firstRing - 1].t > t - RING_LIFE; firstRing--) {
        const { t: struck, vel } = copies[firstRing - 1];
        pulse = Math.max(pulse, vel * Math.exp(-3 * (t - struck)));
      }

      const P = stage.photo, far = 1e6, mirror = params.around === 'mirror';
      floats.set([P.x, P.y, P.w, P.h], 0);
      // where the photo reaches the edge of the reel, or is mirrored, there is no background to show
      floats.set([
        mirror || P.x <= 0 ? -far : P.x, mirror || P.y <= 0 ? -far : P.y,
        mirror || P.x + P.w >= stage.width ? far : P.x + P.w, mirror || P.y + P.h >= stage.height ? far : P.y + P.h,
      ], 4);
      floats.set([...rgb(stage.background), 1, ...rgb(params.lines), 1], 8);
      floats.set([t, start, params.warp, params.warpSpeed, params.travel, pulse, params.shadow, params.dim], 16);
      floats.set([params.outline, params.rings, params.mesh, params.life], 24);
      ints.set([WARPS.indexOf(params.warpKind), firstRing, end, shapes.length], 28);
      device.queue.writeBuffer(settingsBuffer, 0, settings);
      marks.build(plan!, outlines, copies.slice(first, end), t, params);
      if (marks.count) device.queue.writeBuffer(marksBuffer, 0, marks.data, 0, marks.count * FLOATS_PER_MARK);

      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setBindGroup(0, bindings);
      pass.setPipeline(back); pass.draw(3);
      if (end > first) { pass.setPipeline(copy); pass.draw(COPY_VERTICES, end - first, 0, first); }
      if (marks.count) { pass.setPipeline(mark); pass.draw(6, marks.count); }
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    dispose() {
      for (const resource of [texture, letters, distances, settingsBuffer, marksBuffer, copiesBuffer, shapesBuffer]) resource?.destroy();
      ctx.unconfigure();
    },
  };
}

/** Every letter the labels use, side by side: red is the letter, green the same but thicker, for its shade. */
function uploadLetters(device: GPUDevice): GPUTexture {
  const width = GLYPH.width * GLYPHS.length, height = GLYPH.height;
  const ctx = new OffscreenCanvas(width, height).getContext('2d')!;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'lighter';
  ctx.font = '600 24px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f00'; ctx.strokeStyle = '#0f0'; ctx.lineWidth = 5; ctx.lineJoin = 'round';
  [...GLYPHS].forEach((c, i) => {
    ctx.save();
    ctx.beginPath(); ctx.rect(i * GLYPH.width, 0, GLYPH.width, height); ctx.clip();
    for (const draw of ['strokeText', 'fillText'] as const) ctx[draw](c, (i + 0.5) * GLYPH.width, height / 2);
    ctx.restore();
  });
  const texture = device.createTexture({
    size: [width, height], format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  device.queue.copyExternalImageToTexture({ source: ctx.canvas }, { texture }, [width, height]);
  return texture;
}

import type { Clip } from '../core/clip.ts';
import type { Note } from '../core/midi.ts';
import type { Values } from '../core/params.ts';
import { buildStage, REEL, type Frame, type Stage } from '../core/stage.ts';
import type { AnyLook, PlanInput, Renderer } from '../looks/look.ts';
import { gpuDevice } from './gpu.ts';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface ReelSettings { frame: Frame; look: Values<any> }

/** The picture at any moment. Preview and export both use it. */
export class Reel {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  stage: Stage | null = null;
  /** true once the graphics device this look was using is gone: `load` it again */
  lost = false;
  #ctx: Ctx2D;
  #look: AnyLook | null = null;
  #photo: ImageBitmap | null = null;
  #renderer: Renderer<any, any> | null = null;
  #study: unknown;
  #input: PlanInput | null = null;
  #plan: unknown;
  #settings: ReelSettings | null = null;
  #lastT = -Infinity;
  #loads = 0;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    canvas.width = REEL.width; canvas.height = REEL.height;
    this.canvas = canvas;
    this.#ctx = canvas.getContext('2d') as Ctx2D;
  }

  /** Prepares a look for a photo; call `update` next. False if a later `load` replaced this one. */
  async load(look: AnyLook, photo: ImageBitmap): Promise<boolean> {
    const load = ++this.#loads;
    let device: GPUDevice | null = null;
    const study = await look.study?.(photo);
    if (load !== this.#loads) return false;
    const renderer = await look.createRenderer({ photo, gpu: async () => device = await gpuDevice() });
    if (load !== this.#loads) { renderer.dispose(); return false; }
    this.#renderer?.dispose();
    this.#look = look; this.#photo = photo; this.#study = study; this.#renderer = renderer;
    this.stage = null; this.lost = false;
    (device as GPUDevice | null)?.lost.then(() => { if (renderer === this.#renderer) this.lost = true; });
    return true;
  }

  /** Rebuilds everything from the music and the settings. */
  update(notes: Note[], clip: Clip, settings: ReelSettings) {
    if (!this.#look || !this.#photo) return;
    this.stage = buildStage(this.#photo, settings.frame);
    this.#input = { notes, clip, stage: this.stage, study: this.#study };
    this.#plan = this.#look.plan(this.#input, settings.look);
    this.restart(settings);
  }

  /** Starts the picture over with the same plan: enough after a change to a `live` setting. */
  restart(settings: ReelSettings) {
    this.#settings = settings;
    if (!this.stage) return;
    this.#renderer!.reset(this.#plan, this.stage, settings.look);
    this.#lastT = -Infinity;
  }

  /** Draws the reel at `t`, in song seconds. */
  draw(t: number) {
    if (!this.stage) return;
    if (this.lost) throw new Error('The graphics device was reset');
    const settings = this.#settings!, renderer = this.#renderer!;
    if (t < this.#lastT) this.restart(settings);
    this.#lastT = t;
    renderer.frame(t, settings.look);
    this.#ctx.drawImage(renderer.canvas, 0, 0);
  }

  dispose() {
    this.#loads++; // drops a load still under way
    this.#renderer?.dispose();
    this.#renderer = null; this.stage = null;
  }

  /** The settings of the look to change after a click at a point of the reel; null for none. */
  pick(point: { x: number; y: number }): Partial<Values<any>> | null {
    return this.stage ? this.#look!.pick?.(this.#input!, this.#settings!.look, point) ?? null : null;
  }

  describe(t: number): string {
    return this.stage ? this.#look!.describe?.(this.#plan, t) ?? '' : '';
  }
}

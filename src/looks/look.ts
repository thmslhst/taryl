import type { Clip } from '../core/clip.ts';
import type { Note } from '../core/midi.ts';
import type { ParamSpecs, Values } from '../core/params.ts';
import type { Stage } from '../core/stage.ts';

// A look is one way to turn the photo and the music into a picture. It has two separate halves:
// `plan` decides what happens (plain data, no drawing) and a renderer draws that plan.
// Looks never touch the page, the audio player or the saved settings.

export interface PlanInput<Study = unknown> {
  /** every note of the song, sorted, in song seconds (MIDI offset already applied) */
  notes: Note[];
  clip: Clip;
  stage: Stage;
  /** what the look's `study` returned for this photo */
  study: Study;
}

export interface RenderEnv {
  /** the photo at its original size */
  photo: ImageBitmap;
  /** the shared WebGPU device; fails if the browser has none */
  gpu(): Promise<GPUDevice>;
}

export interface Renderer<S extends ParamSpecs, Plan> {
  /** what the look draws on, at the size of the reel */
  readonly canvas: OffscreenCanvas;
  /** Goes back to the first frame of the clip, with this plan. */
  reset(plan: Plan, stage: Stage, params: Values<S>): void;
  /** Draws the picture at `t`, in song seconds. `t` never goes backwards between two resets. */
  frame(t: number, params: Values<S>): void;
  dispose(): void;
}

export interface Look<S extends ParamSpecs, Plan, Study = unknown> {
  id: string;
  name: string;
  /** the settings panel is built from this */
  params: S;
  /** Looks at the photo itself, before the first plan. Asked for at every load: keep the result per photo. */
  study?(photo: ImageBitmap): Promise<Study>;
  /** Same input and settings, same plan: anything random must come from a seed setting. */
  plan(input: PlanInput<Study>, params: Values<S>): Plan;
  /** The settings to change when the picture is clicked at a point, in reel pixels; null for none. */
  pick?(input: PlanInput<Study>, params: Values<S>, point: { x: number; y: number }): Partial<Values<S>> | null;
  /** One line about the plan at `t`, shown under the preview. */
  describe?(plan: Plan, t: number): string;
  createRenderer(env: RenderEnv): Promise<Renderer<S, Plan>>;
}

/** Any look, for code that handles them all the same way. */
export type AnyLook = Look<any, any, any>;

import type { Look } from '../look.ts';
import { specimenParams } from './params.ts';
import { describe, plan, type SpecimenPlan } from './plan.ts';
import type { Recognized } from './recognize.ts';
import { study } from './study.ts';
import { createRenderer } from './webgpu.ts';

/** Finds a shape that stands out in the photo; each note sends out a copy of it, on a plain background. */
export const specimen: Look<typeof specimenParams, SpecimenPlan, Recognized> = {
  id: 'specimen', name: 'Specimen', params: specimenParams, study, plan, describe, createRenderer,
};

import type { Look } from '../look.ts';
import { specimenParams } from './params.ts';
import { describe, pick, plan, type SpecimenPlan } from './plan.ts';
import type { Recognized } from './recognize.ts';
import { study } from './study.ts';
import { createRenderer } from './webgpu.ts';

/** Finds a shape that stands out in the photo and outlines it; each note sends out a warped copy of it. */
export const specimen: Look<typeof specimenParams, SpecimenPlan, Recognized> = {
  id: 'specimen', name: 'Specimen', params: specimenParams, study, plan, pick, describe, createRenderer,
};

import type { Look } from '../look.ts';
import { createRenderer } from './canvas2d.ts';
import { tilesParams } from './params.ts';
import { describe, plan, type TilesPlan } from './plan.ts';

/** Each note lays a tile, sampled from the photo, in the border around it. */
export const tiles: Look<typeof tilesParams, TilesPlan> = {
  id: 'tiles', name: 'Tiles', params: tilesParams, plan, describe, createRenderer,
};

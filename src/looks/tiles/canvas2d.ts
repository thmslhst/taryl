import { clamp } from '../../core/math.ts';
import { REEL, type Stage } from '../../core/stage.ts';
import type { RenderEnv, Renderer } from '../look.ts';
import type { TilesParams, tilesParams } from './params.ts';
import type { Tile, TilesPlan } from './plan.ts';

const FLASH_LEN = 0.35; // seconds a new tile glows
const LINE_LEN = 0.6;   // seconds a source line stays visible

function layer() {
  const canvas = new OffscreenCanvas(REEL.width, REEL.height);
  return { canvas, ctx: canvas.getContext('2d')! };
}

export async function createRenderer({ photo }: RenderEnv): Promise<Renderer<typeof tilesParams, TilesPlan>> {
  const out = layer();
  const framed = layer(); // the photo on its background: what tiles are sampled from
  const laid = layer();   // the same with every tile laid so far
  let framedStage: Stage | null = null;
  let tiles: Tile[] = [], count = 0; // how many of them are in `laid`

  function drawTile(ctx: OffscreenCanvasRenderingContext2D, tile: Tile, alpha: number) {
    const s = tile.source;
    ctx.globalAlpha = alpha;
    ctx.drawImage(framed.canvas, s.x, s.y, s.w, s.h, tile.x, tile.y, tile.w, tile.h);
  }

  function drawFramed(stage: Stage) {
    const { ctx } = framed, P = stage.photo, was = framedStage;
    if (was && was.background === stage.background && was.photo.x === P.x && was.photo.y === P.y
      && was.photo.w === P.w && was.photo.h === P.h) return; // scaling the photo is slow: only when needed
    ctx.fillStyle = stage.background; ctx.fillRect(0, 0, stage.width, stage.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, P.x, P.y, P.w, P.h);
    framedStage = stage;
  }

  function drawFlashes(t: number, flash: number) {
    const { ctx } = out;
    ctx.globalCompositeOperation = 'lighter';
    for (let k = count - 1; k >= 0 && tiles[k].t > t - FLASH_LEN; k--) {
      const e = 1 - (t - tiles[k].t) / FLASH_LEN;
      drawTile(ctx, tiles[k], flash * e * e * (0.35 + 0.65 * tiles[k].vel / 127));
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  // white line from a tile to the spot in the photo it was sampled from
  function drawSourceLines(t: number, opacity: number) {
    const { ctx } = out;
    ctx.strokeStyle = '#fff'; ctx.lineCap = 'round';
    for (let k = count - 1; k >= 0 && tiles[k].t > t - LINE_LEN; k--) {
      const tile = tiles[k], s = tile.source;
      ctx.globalAlpha = opacity * (1 - (t - tile.t) / LINE_LEN);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(clamp(s.x + s.w / 2, tile.x, tile.x + tile.w), clamp(s.y + s.h / 2, tile.y, tile.y + tile.h));
      ctx.lineTo(clamp(tile.x + tile.w / 2, s.x, s.x + s.w), clamp(tile.y + tile.h / 2, s.y, s.y + s.h));
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.strokeRect(s.x, s.y, s.w, s.h);
    }
    ctx.globalAlpha = 1;
  }

  return {
    canvas: out.canvas,
    reset(plan: TilesPlan, stage: Stage, params: TilesParams) {
      drawFramed(stage);
      laid.ctx.globalAlpha = 1;
      laid.ctx.drawImage(framed.canvas, 0, 0);
      for (const tile of plan.prefill) drawTile(laid.ctx, tile, params.prefillOp);
      tiles = plan.tiles; count = 0;
    },
    frame(t: number, params: TilesParams) {
      for (; count < tiles.length && tiles[count].t <= t; count++) {
        drawTile(laid.ctx, tiles[count], 1 - params.velOp + params.velOp * (tiles[count].vel / 127));
      }
      out.ctx.drawImage(laid.canvas, 0, 0);
      if (params.flash > 0) drawFlashes(t, params.flash);
      if (params.gizmo > 0) drawSourceLines(t, params.gizmo);
    },
    dispose() {},
  };
}

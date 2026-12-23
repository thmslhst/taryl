import { timingParams, type Timing } from '../core/clip.ts';
import { parseValues, type ParamSpecs, type Values } from '../core/params.ts';
import { frameParams, type Frame } from '../core/stage.ts';
import { looks } from '../looks/index.ts';
import type { AnyLook } from '../looks/look.ts';
import { stripParams, type StripParams } from '../overlays/notes-strip.ts';

// Settings saved in this browser: those shared by every look, then each look's own.
const STORE = 'taryl:settings:v2', STORE_V1 = 'taryl:settings:v1';

export interface Settings {
  frame: Frame;
  timing: Timing;
  strip: StripParams;
  look: string;
  looks: Record<string, Values<ParamSpecs>>;
}

const read = (key: string) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };

// v1 kept everything in one flat list, named after the page's controls
const fromV1 = (o: Record<string, unknown>) => ({
  frame: { margin: o.margin, background: o.grey },
  timing: { start: o.clipIn, length: o.clipLen, midiOffset: o.offset },
  strip: { position: o.vizPos, height: o.vizH, background: o.vizBg },
  looks: { tiles: o },
});

export function loadSettings(): Settings {
  const v1 = read(STORE_V1), saved = read(STORE) ?? (v1 && fromV1(v1)) ?? {};
  return {
    frame: parseValues(frameParams, saved.frame),
    timing: parseValues(timingParams, saved.timing),
    strip: parseValues(stripParams, saved.strip),
    look: looks.find(l => l.id === saved.look)?.id ?? looks[0].id,
    looks: Object.fromEntries(looks.map(l => [l.id, parseValues(l.params as ParamSpecs, saved.looks?.[l.id])])),
  };
}

export function saveSettings(settings: Settings) {
  try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch {}
}

/** Back to defaults at the next load. The entry stays, empty, so v1's settings don't come back. */
export function resetSettings() {
  localStorage.setItem(STORE, '{}');
}

export const lookOf = (settings: Settings): AnyLook => looks.find(l => l.id === settings.look)!;

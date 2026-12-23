// A setting is declared once, and that gives its control in the panel, its label, its
// default and its saved value.
interface Common { label: string }

export interface RangeSpec extends Common {
  kind: 'range'; min: number; max: number; step: number; default: number;
  format?: (v: number) => string;
  live?: boolean;
}
export interface NumberSpec extends Common { kind: 'number'; min?: number; step: number; default: number; live?: boolean }
export interface SeedSpec extends Common { kind: 'seed'; default: number; live?: boolean }
export interface ColorSpec extends Common { kind: 'color'; default: string; live?: boolean }
export interface SelectSpec<T extends string = string> extends Common {
  kind: 'select'; options: Record<T, string>; default: T; live?: boolean;
}
/** `live: true` on a setting: changing it only redraws. Any other change rebuilds the plan. */
export type ParamSpec = RangeSpec | NumberSpec | SeedSpec | ColorSpec | SelectSpec;
export type ParamSpecs = Record<string, ParamSpec>;

type ValueOf<S> = S extends SelectSpec<infer T> ? T : S extends ColorSpec ? string : number;
/** The values that go with a set of specs, e.g. { flash: number, order: 'scatter' | 'rise' } */
export type Values<S extends ParamSpecs> = { [K in keyof S]: ValueOf<S[K]> };

type Options<S> = Omit<S, 'kind' | 'label'>;
export const range = (label: string, o: Options<RangeSpec>): RangeSpec => ({ kind: 'range', label, ...o });
export const number = (label: string, o: Options<NumberSpec>): NumberSpec => ({ kind: 'number', label, ...o });
export const seed = (label: string, o: Options<SeedSpec>): SeedSpec => ({ kind: 'seed', label, ...o });
export const color = (label: string, o: Options<ColorSpec>): ColorSpec => ({ kind: 'color', label, ...o });
export const select = <T extends string>(label: string, o: { options: Record<T, string>; default: NoInfer<T>; live?: boolean }): SelectSpec<T> =>
  ({ kind: 'select', label, ...o });

/** Turns a raw value (from a control or from storage) into a valid one for this setting. */
export function parseValue(spec: ParamSpec, raw: unknown): number | string {
  if (spec.kind === 'select') return typeof raw === 'string' && Object.hasOwn(spec.options, raw) ? raw : spec.default;
  if (spec.kind === 'color') return typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw) ? raw : spec.default;
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return spec.default;
  return spec.kind === 'range' ? Math.max(spec.min, Math.min(spec.max, n)) : n;
}

/** Valid values for a set of specs; anything missing or invalid in `raw` gets its default. */
export function parseValues<S extends ParamSpecs>(specs: S, raw: unknown): Values<S> {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(specs).map(([id, spec]) => [id, parseValue(spec, src[id])])) as Values<S>;
}

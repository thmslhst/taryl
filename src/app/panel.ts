import { parseValue, type ParamSpec, type ParamSpecs, type Values } from '../core/params.ts';
import { el } from './dom.ts';

export interface Controls {
  /** Shows the current values, after they were changed from elsewhere. */
  sync(): void;
}

/**
 * Fills `box` with one row per setting. A control writes straight into `values`, then calls
 * `onChange` with the setting it belongs to.
 */
export function buildControls<S extends ParamSpecs>(
  box: HTMLElement, name: string, specs: S, values: Values<S>, onChange: (spec: ParamSpec) => void,
): Controls {
  const store = values as Record<string, number | string>;
  const syncs: (() => void)[] = [];

  const rows = Object.entries(specs).map(([key, spec]) => {
    const id = `${name}-${key}`;
    const input = createInput(spec, id);
    const readout = el('span');
    const sync = () => {
      input.value = String(store[key]);
      if (spec.kind === 'range') readout.textContent = (spec.format ?? String)(store[key] as number);
    };
    const set = (raw: unknown) => {
      store[key] = parseValue(spec, raw);
      if (spec.kind === 'range') sync(); // not for number fields: it would fight with typing
      onChange(spec);
    };
    input.addEventListener('input', () => set(input.value));
    input.addEventListener('change', sync);
    syncs.push(sync); sync();

    const label = el('label', { htmlFor: id, textContent: spec.label });
    if (spec.kind === 'range') return el('div', { className: 'row' }, label, input, readout);
    if (spec.kind !== 'seed') return el('div', { className: 'row two' }, label, input);
    const reroll = el('button', { textContent: '↻', title: 'New random layout',
      onclick: () => { set(Math.floor(Math.random() * 1e6)); sync(); } });
    return el('div', { className: 'row two' }, label, el('div', { className: 'seed' }, input, reroll));
  });

  box.replaceChildren(...rows);
  return { sync: () => syncs.forEach(s => s()) };
}

function createInput(spec: ParamSpec, id: string): HTMLInputElement | HTMLSelectElement {
  if (spec.kind === 'select') {
    return el('select', { id }, ...Object.entries(spec.options).map(([value, textContent]) => el('option', { value, textContent })));
  }
  const input = el('input', { id, type: spec.kind === 'seed' ? 'number' : spec.kind });
  if (spec.kind === 'range' || spec.kind === 'number') {
    if (spec.min != null) input.min = String(spec.min);
    if (spec.kind === 'range') input.max = String(spec.max);
    input.step = String(spec.step);
  }
  return input;
}

import { parseValue, type ParamSpec, type ParamSpecs, type Values } from '../core/params.ts';
import { el } from './dom.ts';

/**
 * Fills `box` with one row per setting. A control writes straight into `values`, then calls `onChange`.
 */
export function buildControls<S extends ParamSpecs>(
  box: HTMLElement, name: string, specs: S, values: Values<S>, onChange: () => void,
) {
  const store = values as Record<string, number | string>;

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
      showRows();
      onChange();
    };
    input.addEventListener('input', () => set(input.value));
    input.addEventListener('change', sync);
    sync();

    const label = el('label', { htmlFor: id, textContent: spec.label });
    if (spec.kind === 'range') return el('div', { className: 'row' }, label, input, readout);
    return el('div', { className: 'row two' }, label, input);
  });
  /** Hides the settings that don't matter with the current values. */
  function showRows() {
    Object.values(specs).forEach((spec, i) => { rows[i].hidden = !(spec.only?.(store) ?? true); });
  }
  showRows();

  box.replaceChildren(...rows);
}

function createInput(spec: ParamSpec, id: string): HTMLInputElement | HTMLSelectElement {
  if (spec.kind === 'select') {
    return el('select', { id }, ...Object.entries(spec.options).map(([value, textContent]) => el('option', { value, textContent })));
  }
  const input = el('input', { id, type: spec.kind });
  if (spec.kind === 'range' || spec.kind === 'number') {
    if (spec.min != null) input.min = String(spec.min);
    if (spec.kind === 'range') input.max = String(spec.max);
    input.step = String(spec.step);
  }
  return input;
}

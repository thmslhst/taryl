import { $ } from './dom.ts';

// The line under the preview. Messages stay until the next one; the running description of the
// reel replaces them, except those shown with `hold`.
let heldUntil = 0;

export function showStatus(msg: string, { warn = false, hold = 0 } = {}) {
  const line = $('status');
  if (line.textContent !== msg) line.textContent = msg;
  line.classList.toggle('warn', warn);
  if (hold) heldUntil = performance.now() + hold * 1000;
}
export function describeReel(text: string) {
  if (performance.now() > heldUntil) showStatus(text);
}

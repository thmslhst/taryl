import { $, el } from './dom.ts';
import { showStatus } from './status.ts';

// Files live in the imported folder, which Taryl's helper (server.py) lists, serves and saves into.
// The names of the last image, audio and MIDI used are kept in this browser and reopened next time.

export type Kind = 'img' | 'audio' | 'midi';
/** The names, in imported, of the files in use. */
export type SourceNames = Partial<Record<Kind, string>>;
interface Imported { name: string; kind: Kind; size: number; mtime: number }
type OpenFile = (kind: Kind, blob: Blob, name: string) => Promise<void>;

const FILES_STORE = 'taryl:files:v2';
export const KINDS: [Kind, string][] = [['img', 'Images'], ['audio', 'Audio'], ['midi', 'MIDI']];

const lastFiles = (): SourceNames => { try { return JSON.parse(localStorage.getItem(FILES_STORE) || '{}'); } catch { return {}; } };
const remember = (kind: Kind, name: string) => {
  try { localStorage.setItem(FILES_STORE, JSON.stringify({ ...lastFiles(), [kind]: name })); } catch {}
};
const kindOf = (f: File): Kind | null => /\.midi?$/i.test(f.name) ? 'midi'
  : f.type.startsWith('image/') ? 'img'
  : f.type.startsWith('audio/') || /\.(wav|aiff?|mp3|m4a|flac|ogg|aac)$/i.test(f.name) ? 'audio' : null;
export const SAVE_EXTENSION = '.taryl';
const isSaveFile = (f: File) => f.name.toLowerCase().endsWith(SAVE_EXTENSION);
const fileURL = (name: string) => 'imported/' + encodeURIComponent(name);
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const fmtSize = (b: number) => b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
const fmtDate = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Sets up importing and the imported-files browser. `open` is called with each file to use,
 * `openSave` with a save file dropped on the page.
 */
export function createLibrary(open: OpenFile, openSave: (file: File) => Promise<void>) {
  let shown: Kind | 'all' = 'all';
  const dialog = $('lib'), picker = $<HTMLInputElement>('fImport');
  const tabs = [...document.querySelectorAll<HTMLElement>('#libTabs button')];

  const use: OpenFile = async (kind, blob, name) => { await open(kind, blob, name); remember(kind, name); };

  // a file already in imported
  async function openImported(kind: Kind, name: string) {
    const r = await fetch(fileURL(name), { cache: 'no-store' });
    if (!r.ok) throw new Error(`${name} is no longer in imported`);
    await use(kind, await r.blob(), name);
  }

  // files from the computer (dropped or "Import from computer"): copied into imported, then used
  async function importFile(f: File) {
    const kind = kindOf(f);
    if (!kind) return showStatus(`${f.name}: not an image, audio or MIDI file`, { warn: true });
    let name = f.name;
    try {
      const r = await fetch(fileURL(f.name), { method: 'PUT', body: f,
        headers: { 'X-Taryl': '1', 'X-Last-Modified': String(f.lastModified || 0) } });
      if (!r.ok) throw new Error(await r.text());
      name = (await r.json()).name;   // "name 2.jpg" if a different file already had that name
    } catch (e) {
      showStatus(`Couldn’t copy ${f.name} into imported (${message(e)})`, { warn: true, hold: 8 });
    }
    try { await use(kind, f, name); } catch (e) { showStatus(message(e), { warn: true }); }
    if (!dialog.hidden) render();
  }
  async function importFiles(files: File[]) {
    for (const f of files) if (!isSaveFile(f)) await importFile(f);
    const save = files.find(isSaveFile); // last: it may need the files dropped with it
    if (save) await openSave(save);
  }

  async function render() {
    const body = $('libBody');
    for (const b of tabs) b.classList.toggle('on', b.dataset.k === shown);
    let files: Imported[];
    try {
      const r = await fetch('api/files', { cache: 'no-store' });
      if (!r.ok) throw new Error();
      files = await r.json();
    } catch {
      body.replaceChildren(el('p', { className: 'hint warn', textContent: 'Couldn’t read the imported folder. Quit and reopen Taryl.' }));
      return;
    }
    const current = lastFiles(), out: HTMLElement[] = [];
    for (const [kind, title] of KINDS) {
      if (shown !== 'all' && shown !== kind) continue;
      const list = files.filter(f => f.kind === kind);
      if (!list.length && shown === 'all') continue;
      out.push(el('h2', { textContent: `${title} · ${list.length}` }));
      if (!list.length) {
        out.push(el('p', { className: 'hint', textContent: `No ${title.toLowerCase()} yet: drop some here or use Import from computer.` }));
        continue;
      }
      const button = (f: Imported, className: string, ...kids: Node[]) => el('button', {
        className: className + (current[kind] === f.name ? ' on' : ''),
        title: `${f.name} · ${fmtSize(f.size)} · ${fmtDate(f.mtime)}`,
        onclick: async () => {
          close();
          try { await openImported(kind, f.name); } catch (e) { showStatus(message(e), { warn: true }); }
        },
      }, ...kids);
      const meta = (textContent: string) => el('span', { className: 'meta', textContent });
      out.push(kind === 'img'
        ? el('div', { className: 'grid' }, ...list.map(f => button(f, 'tile',
            el('img', { src: `thumb/${encodeURIComponent(f.name)}?v=${f.mtime}`, loading: 'lazy', alt: '' }),
            el('span', { textContent: f.name }))))
        : el('div', {}, ...list.map(f => button(f, 'item',
            el('span', { textContent: f.name }), meta(fmtSize(f.size)), meta(fmtDate(f.mtime))))));
    }
    if (!out.length) out.push(el('p', { className: 'hint', textContent: 'Nothing imported yet. Drop images, audio or MIDI files here, or use Import from computer.' }));
    body.replaceChildren(...out);
  }

  const show = (kind: Kind | 'all') => { shown = kind; dialog.hidden = false; render(); };
  const close = () => { dialog.hidden = true; };

  for (const b of document.querySelectorAll<HTMLElement>('[data-lib]')) b.onclick = () => show(b.dataset.lib as Kind);
  for (const b of tabs) b.onclick = () => { shown = b.dataset.k as Kind | 'all'; render(); };
  $('openLib').onclick = () => show('all');
  $('libClose').onclick = close;
  dialog.onclick = e => { if (e.target === dialog) close(); };
  addEventListener('keydown', e => { if (e.key === 'Escape' && !dialog.hidden) close(); });
  $('libImport').onclick = () => picker.click();
  $('libReveal').onclick = () => fetch('api/reveal', { method: 'POST', headers: { 'X-Taryl': '1' } });
  picker.addEventListener('change', () => {
    const files = [...picker.files ?? []];
    picker.value = '';   // cleared so picking the same file again still works
    close(); importFiles(files);
  });
  addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
  addEventListener('drop', e => {
    e.preventDefault(); document.body.classList.remove('drag');
    importFiles([...e.dataTransfer?.files ?? []]);
  });

  return {
    /** Uses a file that is already in imported. */
    openImported,
    /** Reopens the last files used, skipping those that are gone. */
    async reopenLast() {
      const last = lastFiles();
      for (const kind of ['midi', 'img', 'audio'] as const) {
        const name = last[kind];
        if (name) await openImported(kind, name).catch(() => {});
      }
    },
  };
}

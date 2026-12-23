import { $, el } from './dom.ts';
import { KINDS, SAVE_EXTENSION, type SourceNames } from './library.ts';
import { parseSettings, type Settings } from './settings.ts';
import { showStatus } from './status.ts';

// A save file (.taryl) is JSON: the settings, and the names of the image, audio and MIDI they go with.
// Those three stay in the imported folder, which never overwrites a file, so their names are enough.
// Chrome lets the page write to the file you picked. Other browsers download a new one at each save.

export interface Save { files: SourceNames; settings: Settings }

const VERSION = 1;

/** The text of a save file. The same content always gives the same text. */
function serialize({ files, settings }: Save): string {
  const names = Object.fromEntries(KINDS.map(([kind]) => [kind, files[kind]]));
  return JSON.stringify({ app: 'taryl', version: VERSION, files: names, settings }, null, 2) + '\n';
}

function parse(text: string): Save {
  let raw: any = null;
  try { raw = JSON.parse(text); } catch {}
  if (raw?.app !== 'taryl' || typeof raw.version !== 'number') throw new Error('not a Taryl save file');
  if (raw.version > VERSION) throw new Error('made with a newer version of Taryl');
  const files: SourceNames = {};
  for (const [kind] of KINDS) if (raw.files?.[kind] && typeof raw.files[kind] === 'string') files[kind] = raw.files[kind];
  return { files, settings: parseSettings(raw.settings) };
}

// ---------- the browser's file access ----------
// Chrome only, and not in TypeScript's types yet
declare global {
  interface Window {
    showOpenFilePicker?(options: object): Promise<FileSystemFileHandle[]>;
    showSaveFilePicker?(options: object): Promise<FileSystemFileHandle>;
  }
  interface FileSystemHandle { requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState> }
}
const pickerOptions = { id: 'taryl', types: [{ description: 'Taryl save file', accept: { 'application/json': [SAVE_EXTENSION] } }] };
const isError = (e: unknown, name: string) => e instanceof DOMException && e.name === name;

/** The save file in use. It's kept for the next visit, in IndexedDB because localStorage can't hold a handle. */
interface Current {
  name: string;
  /** what the file contains */
  text: string;
  /** lets the page write to it; null if it can't */
  handle: FileSystemFileHandle | null;
}
function withStore<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('taryl', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('save');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result, request = use(db.transaction('save', mode).objectStore('save'));
      request.onsuccess = () => { resolve(request.result); db.close(); };
      request.onerror = () => { reject(request.error); db.close(); };
    };
  });
}

interface Hooks {
  /** What to save now. */
  contents(): Save;
  /** Puts a save on the page. Returns what went wrong, e.g. a file that is gone. */
  apply(save: Save): Promise<string[]>;
}

/** Sets up Open, Save and Save as. They stay disabled until `start`. */
export function createSaveFile(hooks: Hooks) {
  const openButton = $<HTMLButtonElement>('openSave'), saveButton = $<HTMLButtonElement>('save'), saveAsButton = $<HTMLButtonElement>('saveAs');
  let current: Current | null = null;
  let busy = true;

  function setBusy(on: boolean) { busy = openButton.disabled = saveButton.disabled = saveAsButton.disabled = on; }
  /** One thing at a time: a second click while a file dialog is open does nothing. */
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try { await task(); } catch (e) {
      if (!isError(e, 'AbortError')) showStatus(e instanceof Error ? e.message : String(e), { warn: true, hold: 8 }); // AbortError: dialog closed
    }
    setBusy(false);
    changed();
  }

  const edited = () => serialize(hooks.contents()) !== current?.text;
  function changed() {
    $('saveName').textContent = current?.name ?? 'Not saved yet';
    $('saveEdited').hidden = !current || !edited();
  }
  function setCurrent(next: Current) {
    current = next;
    withStore('readwrite', store => store.put(next, 'current')).catch(() => {}); // only means it won't be there next time
  }

  // ---------- save ----------
  async function save(pickNew: boolean) {
    let handle = pickNew ? null : current?.handle ?? null;
    if (handle && await handle.requestPermission({ mode: 'readwrite' }) !== 'granted') {
      throw new Error(`Chrome wasn’t allowed to change ${handle.name}. Save again to allow it, or use Save as.`);
    }
    const suggestedName = current?.name ?? 'reel' + SAVE_EXTENSION;
    if (!handle && window.showSaveFilePicker) handle = await window.showSaveFilePicker({ ...pickerOptions, suggestedName });

    const text = serialize(hooks.contents()), name = handle?.name ?? suggestedName;
    if (handle) {
      try {
        const file = await handle.createWritable();
        await file.write(text);
        await file.close(); // the file on disk is only replaced here, in one go
      } catch (e) {
        throw new Error(isError(e, 'NotFoundError')
          ? `${name} was moved or deleted. Use Save as to save it again.`
          : `Couldn’t save ${name}: ${e instanceof Error ? e.message : e}`);
      }
    } else {
      const href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      el('a', { href, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    }
    setCurrent({ name, text, handle });
    showStatus(`Saved ${name}`, { hold: 4 });
  }

  // ---------- open ----------
  async function open(file: File, handle: FileSystemFileHandle | null) {
    let save: Save;
    try { save = parse(await file.text()); } catch (e) { throw new Error(`Couldn’t open ${file.name}: ${e instanceof Error ? e.message : e}`); }
    const anythingToLose = Object.keys(hooks.contents().files).length > 0 && edited();
    if (anythingToLose && !confirm(`Open ${file.name}? Changes you haven’t saved to a file will be lost.`)) return;
    const problems = await hooks.apply(save);
    setCurrent({ name: file.name, text: serialize(save), handle });
    if (problems.length) showStatus(`Opened ${file.name}, but: ${problems.join(', ')}`, { warn: true, hold: 15 });
    else showStatus(`Opened ${file.name}`, { hold: 4 });
  }
  async function pickAndOpen() {
    if (window.showOpenFilePicker) {
      const [handle] = await window.showOpenFilePicker(pickerOptions);
      return open(await handle.getFile(), handle);
    }
    const file = await new Promise<File | undefined>(resolve => {
      const input = el('input', { type: 'file', accept: SAVE_EXTENSION, onchange: () => resolve(input.files?.[0]), oncancel: () => resolve(undefined) });
      input.click();
    });
    if (file) await open(file, null);
  }

  openButton.onclick = () => run(pickAndOpen);
  saveButton.onclick = () => run(() => save(false));
  saveAsButton.onclick = () => run(() => save(true));
  addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key !== 's' && key !== 'o') return;
    e.preventDefault(); // the browser's own Save page and Open file
    if (!e.repeat) (key === 'o' ? openButton : e.shiftKey ? saveAsButton : saveButton).click();
  });

  return {
    /** Call after any change to what `contents` returns. */
    changed,
    /** Opens a save file that was dropped on the page. */
    openDropped: (file: File) => run(() => open(file, null)),
    /** Call once the page has its settings and files back: picks up the save file of the last visit. */
    async start() {
      current = await withStore<Current | undefined>('readonly', store => store.get('current')).catch(() => undefined) ?? null;
      setBusy(false);
      changed();
    },
  };
}

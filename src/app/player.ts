/** Plays the song, to the speakers and to a stream that export can record. */
export function createPlayer() {
  const audio = new Audio();
  audio.preload = 'auto';
  let graph: { ctx: AudioContext; stream: MediaStream } | null = null;

  const seek = (t: number) => new Promise<void>(resolve => {
    if (Math.abs(audio.currentTime - t) < 0.001) return resolve();
    audio.addEventListener('seeked', () => resolve(), { once: true });
    audio.currentTime = t;
  });

  return {
    /** Length of the song in seconds; 0 until one is loaded. */
    get duration() { return audio.duration || 0; },
    get time() { return audio.currentTime; },
    set time(t: number) { audio.currentTime = t; },
    seek,
    async load(blob: Blob) {
      audio.src = URL.createObjectURL(blob);
      await new Promise<void>((resolve, reject) => {
        audio.onloadedmetadata = () => resolve();
        audio.onerror = () => reject(new Error('Could not read audio'));
      });
    },
    /** Must be called from a click: browsers don't let a page make sound before one. Gives the stream. */
    async unlock(): Promise<MediaStream> {
      if (!graph) {
        const ctx = new AudioContext(), src = ctx.createMediaElementSource(audio), dest = ctx.createMediaStreamDestination();
        src.connect(ctx.destination); src.connect(dest);
        graph = { ctx, stream: dest.stream };
      }
      await graph.ctx.resume();
      return graph.stream;
    },
    play: () => audio.play(),
    pause: () => audio.pause(),
  };
}

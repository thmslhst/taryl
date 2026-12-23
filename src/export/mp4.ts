import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality } from 'mediabunny';
import type { Clip } from '../core/clip.ts';
import type { Note } from '../core/midi.ts';
import { REEL } from '../core/stage.ts';
import type { AnyLook } from '../looks/look.ts';
import { Reel, type ReelSettings } from '../render/reel.ts';

const FPS = 30, SAMPLE_RATE = 48000;
// A ceiling: calm pictures use less. Looks that move every pixel need it to keep fine detail.
const VIDEO_BITRATE = 32e6;

/** Everything the video is made of. The export works on its own copy, so the page stays usable. */
export interface ExportJob {
  look: AnyLook;
  photo: ImageBitmap;
  /** every note of the song, in song seconds */
  notes: Note[];
  clip: Clip;
  settings: ReelSettings;
  /** the audio file */
  song: Blob;
}

/**
 * Draws the reel frame by frame and encodes it as an MP4. A slow look takes longer but never loses
 * a frame. `onProgress` gets values from 0 to 1. Aborting `signal` rejects with its reason.
 */
export async function exportMp4(job: ExportJob, onProgress: (done: number) => void, signal: AbortSignal): Promise<Blob> {
  const { clip, look, photo, notes } = job, settings = structuredClone(job.settings);
  const frames = Math.max(1, Math.round((clip.end - clip.start) * FPS));

  const reel = new Reel(new OffscreenCanvas(REEL.width, REEL.height));
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  try {
    await reel.load(look, photo);
    reel.update(notes, clip, settings);

    const video = new CanvasSource(reel.canvas, { codec: 'avc', quality: new Quality({ bitrate: VIDEO_BITRATE }) });
    const audio = new AudioBufferSource({ codec: 'aac', quality: new Quality({ bitrate: 256e3 }) });
    output.addVideoTrack(video, { frameRate: FPS });
    output.addAudioTrack(audio);
    const sound = await clipSound(job.song, clip.start, frames / FPS);
    signal.throwIfAborted();
    await output.start();
    await audio.add(sound);
    audio.close();

    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted();
      reel.draw(clip.start + i / FPS);
      await video.add(i / FPS, 1 / FPS); // waits when the encoder is behind
      onProgress((i + 1) / frames);
    }
    video.close();
    await output.finalize();
    signal.throwIfAborted();
    return new Blob([target.buffer!], { type: 'video/mp4' });
  } catch (e) {
    if (output.state !== 'finalized') await output.cancel();
    throw e;
  } finally {
    reel.dispose();
  }
}

/** The part of the song that starts at `start`, in stereo, exactly `length` seconds long. */
async function clipSound(song: Blob, start: number, length: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.round(length * SAMPLE_RATE), SAMPLE_RATE);
  const node = ctx.createBufferSource();
  node.buffer = await ctx.decodeAudioData(await song.arrayBuffer());
  node.connect(ctx.destination);
  node.start(0, start);
  return ctx.startRendering();
}

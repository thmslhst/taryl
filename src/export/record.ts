const FORMATS = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4',
  'video/webm;codecs=vp9,opus', 'video/webm'];

export interface Recording {
  /** e.g. video/mp4 */
  type: string;
  /** Ends the recording; `done` then gives the video. */
  stop(): void;
  done: Promise<{ blob: Blob; ext: 'mp4' | 'webm' }>;
}

/** Records what the canvas shows and what the audio stream plays, in real time, until stopped. */
export function record(canvas: HTMLCanvasElement, audio: MediaStream): Recording {
  const mimeType = FORMATS.find(m => MediaRecorder.isTypeSupported(m));
  if (!mimeType) throw new Error('This browser can’t record video');
  const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...audio.getAudioTracks()]);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 16e6, audioBitsPerSecond: 256e3 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<{ blob: Blob; ext: 'mp4' | 'webm' }>(resolve => {
    recorder.onstop = () => resolve({ blob: new Blob(chunks, { type: mimeType }), ext: mimeType.startsWith('video/mp4') ? 'mp4' : 'webm' });
  });
  recorder.start(1000);
  return { type: mimeType.split(';')[0], done, stop: () => { if (recorder.state !== 'inactive') recorder.stop(); } };
}

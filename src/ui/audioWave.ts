/* The loudness shape of a voice note, measured from the audio itself (bridges often send a flat or empty
   waveform). Decoded once per file and kept for the session; only for notes that are on screen. */

const cache = new Map<string, Promise<number[] | null>>();
let ctx: OfflineAudioContext | null = null;

/** `n` bars of 0..1: the loudness (RMS) of each slice, scaled so the loudest slice is 1. Null if it can't be read. */
export function measureWave(src: string, n: number): Promise<number[] | null> {
  const key = `${n}|${src}`;
  let p = cache.get(key);
  if (!p) {
    p = decode(src).then(buf => (buf ? shape(buf, n) : null), () => null);
    cache.set(key, p);
  }
  return p;
}

async function decode(src: string): Promise<AudioBuffer | null> {
  const res = await fetch(src);
  return res.ok ? decodeSound(await res.arrayBuffer()) : null;
}

/** The samples of a sound file, at 16 kHz: enough to draw it and to listen back to speech. */
export function decodeSound(data: ArrayBuffer): Promise<AudioBuffer> {
  ctx ??= new OfflineAudioContext(1, 1, 16000); // only used to decode, never to play
  return ctx.decodeAudioData(data);
}

/** `n` bars of 0..1 from decoded sound. */
export function shape(buf: AudioBuffer, n: number): number[] {
  const data = buf.getChannelData(0);
  const per = Math.max(1, Math.floor(data.length / n));
  const rms = Array.from({ length: n }, (_, i) => {
    let sum = 0;
    const end = Math.min(data.length, (i + 1) * per);
    for (let j = i * per; j < end; j++) sum += data[j] * data[j];
    return Math.sqrt(sum / Math.max(1, end - i * per));
  });
  const top = Math.max(...rms) || 1;
  return rms.map(v => Math.sqrt(v / top)); // square root: quiet speech still shows as a shape
}

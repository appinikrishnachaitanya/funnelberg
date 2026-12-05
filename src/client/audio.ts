// Synthesised sound: no audio files, so nothing extra to download.

let ctx: AudioContext | null = null;
let wind: GainNode | null = null;
let windFilter: BiquadFilterNode | null = null;
let master: GainNode | null = null;
let muted = false;

try {
  muted = localStorage.getItem('fb-muted') === '1';
} catch {
  /* storage blocked */
}

export const isMuted = () => muted;

export const setMuted = (m: boolean) => {
  muted = m;
  try {
    localStorage.setItem('fb-muted', m ? '1' : '0');
  } catch {
    /* storage blocked */
  }
  if (master && ctx) master.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.05);
};

/** Must be called from a user gesture (browsers block audio until then). */
export const unlockAudio = () => {
  if (ctx) {
    void ctx.resume();
    return;
  }
  try {
    ctx = new AudioContext();
  } catch {
    return;
  }
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.8;
  master.connect(ctx.destination);

  const len = ctx.sampleRate * 2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    data[i] = last * 3.5;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  windFilter = ctx.createBiquadFilter();
  windFilter.type = 'bandpass';
  windFilter.frequency.value = 400;
  windFilter.Q.value = 0.8;
  wind = ctx.createGain();
  wind.gain.value = 0;
  src.connect(windFilter).connect(wind).connect(master);
  src.start();
};

/** Wind roar follows the storm's size. */
export const setWind = (level: number) => {
  if (!ctx || !wind || !windFilter) return;
  const t = ctx.currentTime;
  wind.gain.setTargetAtTime(Math.min(0.9, level * 0.16), t, 0.2);
  windFilter.frequency.setTargetAtTime(250 + level * 140, t, 0.3);
};

const blip = (freq: number, dur: number, type: OscillatorType, vol: number, delay = 0) => {
  if (!ctx || !master) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(freq * 0.5, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
};

/** Pop when something is swallowed: bigger things sound deeper. */
export const swallowSound = (size: number) => blip(900 / (0.6 + size), 0.18 + size * 0.05, 'triangle', 0.18);

export const moo = () => blip(170, 0.5, 'sawtooth', 0.06);

export const tierUpSound = () => [523, 659, 784, 1046].forEach((f, i) => blip(f, 0.25, 'square', 0.07, i * 0.08));

export const endSound = () => [784, 659, 523].forEach((f, i) => blip(f, 0.35, 'triangle', 0.12, i * 0.12));

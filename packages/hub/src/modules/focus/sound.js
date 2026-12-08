// Ambient sound engine (offscreen document, Web Audio). Every sound is synthesized — no audio files:
// noise buffers (white / pink / brown) shaped by filters, slow LFOs and randomly scheduled grains
// (rain drops, leaf crackle, fire pops). Layers mix with their own volume under one master volume.
export const SOUNDS = [
  { id: "rain", name: "Mưa" },
  { id: "wind", name: "Gió" },
  { id: "leaves", name: "Lá xào xạc" },
  { id: "waves", name: "Sóng biển" },
  { id: "fire", name: "Lửa trại" },
  { id: "white", name: "Tiếng ồn trắng" },
  { id: "pink", name: "Tiếng ồn hồng" },
  { id: "brown", name: "Tiếng ồn nâu" },
];

let ctx = null;
let master = null;
let noise = null; // { white, pink, brown } AudioBuffers
const layers = new Map(); // id → { gain, stop(), vol }

function audio() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
  }
  return ctx;
}

function buffers() {
  if (noise) return noise;
  const len = ctx.sampleRate * 6;
  const make = (fill) => {
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) fill(b.getChannelData(c));
    return b;
  };
  noise = {
    white: make((d) => {
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }),
    pink: make((d) => {
      // Paul Kellet's refined pink filter
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
    }),
    brown: make((d) => {
      let last = 0;
      for (let i = 0; i < d.length; i++) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        d[i] = last * 3.5;
      }
    }),
  };
  return noise;
}

function src(kind) {
  const s = ctx.createBufferSource();
  s.buffer = buffers()[kind];
  s.loop = true;
  s.loopStart = Math.random() * 2; // de-correlate layers using the same buffer
  s.start(0, Math.random() * 5);
  return s;
}

function filter(type, freq, q = 0.7) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

function lfo(freq, depth, target, offset = null) {
  const o = ctx.createOscillator();
  o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.value = depth;
  o.connect(g).connect(target);
  if (offset != null) target.value = offset;
  o.start();
  return o;
}

const chain = (first, ...rest) => rest.reduce((a, b) => (a.connect(b), b), first);

/** Random short noise bursts through a band-pass filter: rain drops, leaf crackle, fire pops. */
function grains(out, { rate, freq: [f0, f1], q = 2, dur: [d0, d1], level: [l0, l1] }) {
  let timer = 0;
  let ahead = ctx.currentTime;
  const tick = () => {
    const until = ctx.currentTime + 0.25;
    if (ahead < ctx.currentTime) ahead = ctx.currentTime;
    while (ahead < until) {
      ahead += -Math.log(1 - Math.random()) / rate; // Poisson arrivals
      const s = ctx.createBufferSource();
      s.buffer = buffers().white;
      const bp = filter("bandpass", f0 + Math.random() * (f1 - f0), q);
      const g = ctx.createGain();
      const d = d0 + Math.random() * (d1 - d0);
      const lv = l0 + Math.random() * (l1 - l0);
      g.gain.setValueAtTime(0, ahead);
      g.gain.linearRampToValueAtTime(lv, ahead + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, ahead + d);
      chain(s, bp, g, out);
      s.start(ahead, Math.random() * 5, d + 0.02);
    }
  };
  tick();
  timer = setInterval(tick, 120);
  return () => clearInterval(timer);
}

const BUILD = {
  white(out) {
    const s = src("white");
    chain(s, gainOf(0.22), out);
    return [() => s.stop()];
  },
  pink(out) {
    const s = src("pink");
    chain(s, gainOf(0.55), out);
    return [() => s.stop()];
  },
  brown(out) {
    const s = src("brown");
    chain(s, gainOf(0.6), out);
    return [() => s.stop()];
  },
  rain(out) {
    const bed = src("pink");
    chain(bed, filter("highpass", 500), filter("lowpass", 6500), gainOf(0.45), out);
    const rumble = src("brown");
    chain(rumble, filter("lowpass", 280), gainOf(0.25), out);
    const stopDrops = grains(out, { rate: 38, freq: [1800, 6500], q: 3, dur: [0.015, 0.06], level: [0.05, 0.22] });
    return [() => bed.stop(), () => rumble.stop(), stopDrops];
  },
  wind(out) {
    const s = src("brown");
    const bp = filter("bandpass", 500, 0.9);
    const g = gainOf(0.5);
    chain(s, bp, g, out);
    const o1 = lfo(0.09, 280, bp.frequency, 520);
    const o2 = lfo(0.05, 0.3, g.gain, 0.55);
    const w = src("pink");
    const whistle = filter("bandpass", 950, 6);
    const wg = gainOf(0.08);
    chain(w, whistle, wg, out);
    const o3 = lfo(0.07, 220, whistle.frequency, 950);
    return [() => s.stop(), () => w.stop(), () => o1.stop(), () => o2.stop(), () => o3.stop()];
  },
  leaves(out) {
    const s = src("white");
    const hp = filter("highpass", 2600);
    const g = gainOf(0.05);
    chain(s, hp, filter("lowpass", 9000), g, out);
    // gusts: the rustle swells and settles at random
    let timer = setInterval(() => {
      const t = ctx.currentTime;
      g.gain.setTargetAtTime(0.02 + Math.random() * 0.12, t, 0.25 + Math.random() * 0.5);
    }, 650);
    const stopCrackle = grains(out, { rate: 22, freq: [3500, 9000], q: 1.5, dur: [0.005, 0.02], level: [0.02, 0.09] });
    return [() => s.stop(), () => clearInterval(timer), stopCrackle];
  },
  waves(out) {
    const s = src("brown");
    const lp = filter("lowpass", 900);
    const g = gainOf(0.5);
    chain(s, lp, g, out);
    const o1 = lfo(0.085, 0.42, g.gain, 0.5);
    const o2 = lfo(0.085, 450, lp.frequency, 900);
    const foam = src("pink");
    const fg = gainOf(0.08);
    chain(foam, filter("highpass", 1500), fg, out);
    const o3 = lfo(0.085, 0.07, fg.gain, 0.08);
    return [() => s.stop(), () => foam.stop(), () => o1.stop(), () => o2.stop(), () => o3.stop()];
  },
  fire(out) {
    const s = src("brown");
    chain(s, filter("lowpass", 420), gainOf(0.45), out);
    const stopCrackle = grains(out, { rate: 9, freq: [900, 3200], q: 4, dur: [0.004, 0.03], level: [0.1, 0.45] });
    const stopHiss = grains(out, { rate: 30, freq: [4000, 8000], q: 1, dur: [0.002, 0.008], level: [0.01, 0.05] });
    return [() => s.stop(), stopCrackle, stopHiss];
  },
};

function gainOf(v) {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
}

/** Start / update the mix: { mix: { rain: 0.6, … }, volume: 0..1 }. */
export async function play({ mix = {}, volume = 0.7 } = {}) {
  audio();
  if (ctx.state !== "running") await ctx.resume().catch(() => {});
  const t = ctx.currentTime;
  for (const { id } of SOUNDS) {
    const v = Math.max(0, Math.min(1, Number(mix[id]) || 0));
    let l = layers.get(id);
    if (v > 0 && !l) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(master);
      const stops = BUILD[id](gain);
      l = { gain, stops, vol: 0 };
      layers.set(id, l);
    }
    if (!l) continue;
    l.vol = v;
    l.gain.gain.setTargetAtTime(v, t, 0.4);
    if (v === 0) {
      layers.delete(id);
      setTimeout(() => {
        l.stops.forEach((f) => f());
        l.gain.disconnect();
      }, 2500);
    }
  }
  master.gain.setTargetAtTime(Math.max(0, Math.min(1, Number(volume) || 0)), t, 0.5);
  return state();
}

export function stop() {
  if (!ctx) return state();
  master.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
  const old = [...layers.values()];
  layers.clear();
  setTimeout(() => {
    for (const l of old) {
      l.stops.forEach((f) => f());
      l.gain.disconnect();
    }
  }, 1800);
  return { playing: false, layers: {}, ctx: ctx.state };
}

export function state() {
  return { playing: layers.size > 0, layers: Object.fromEntries([...layers].map(([id, l]) => [id, l.vol])), ctx: ctx?.state ?? "none" };
}

/** Soft two-note bell at the end of a phase ("work" = going on a break, "break" = back to work). */
export async function chime({ kind = "work", volume = 0.5 } = {}) {
  audio();
  if (ctx.state !== "running") await ctx.resume().catch(() => {});
  const notes = kind === "work" ? [659.25, 987.77] : [987.77, 659.25];
  const out = ctx.createGain();
  out.gain.value = Math.max(0.05, Math.min(1, volume)) * 0.35;
  out.connect(ctx.destination);
  notes.forEach((f, i) => {
    const t = ctx.currentTime + i * 0.28;
    for (const [mult, lv] of [[1, 1], [2.01, 0.25], [3.02, 0.08]]) {
      const o = ctx.createOscillator();
      o.frequency.value = f * mult;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(lv, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 1.9);
    }
  });
  setTimeout(() => out.disconnect(), 3000);
  return true;
}

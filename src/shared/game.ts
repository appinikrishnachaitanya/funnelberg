// Shared game rules. Used by the client to build the town and by the server
// to validate storms, so both sides always agree on the same town.

export type Kind =
  | 'gnome'
  | 'bin'
  | 'hay'
  | 'cow'
  | 'tree'
  | 'car'
  | 'house'
  | 'barn'
  | 'tower'
  | 'hall';

export type HouseStyle = 'cottage' | 'tall' | 'cabin';

export type PlotOwner = {
  /** Reddit username of the builder. */
  o: string;
  /** House style. */
  s: HouseStyle;
  /** Colour index into WALL_COLORS. */
  c: number;
};

export type Thing = {
  id: string;
  k: Kind;
  x: number;
  z: number;
  /** Rotation in radians. */
  r: number;
  /** Seeded variant, used for colours and scale. */
  v: number;
  /** House plot id, for houses standing on a buildable plot. */
  plot?: string;
  owner?: PlotOwner;
};

export const KINDS: Record<Kind, { size: number; pts: number; label: string }> = {
  gnome: { size: 0.3, pts: 1, label: 'garden gnomes' },
  bin: { size: 0.35, pts: 2, label: 'bins' },
  hay: { size: 0.45, pts: 3, label: 'hay bales' },
  cow: { size: 0.5, pts: 5, label: 'cows' },
  tree: { size: 1.0, pts: 10, label: 'trees' },
  car: { size: 1.3, pts: 25, label: 'cars' },
  house: { size: 2.2, pts: 50, label: 'houses' },
  barn: { size: 3.2, pts: 120, label: 'barns' },
  tower: { size: 4.5, pts: 300, label: 'the water tower' },
  hall: { size: 5.5, pts: 500, label: 'town hall' },
};

export const TIERS: { name: string; min: number; unlocks: string }[] = [
  { name: 'Dust devil', min: 0, unlocks: 'gnomes, bins and cows' },
  { name: 'F1', min: 1.0, unlocks: 'trees' },
  { name: 'F2', min: 1.3, unlocks: 'cars' },
  { name: 'F3', min: 2.2, unlocks: 'houses' },
  { name: 'F4', min: 3.2, unlocks: 'barns' },
  { name: 'F5', min: 4.5, unlocks: 'the water tower' },
  { name: 'F6', min: 5.5, unlocks: 'town hall' },
];

export const STORM_SECONDS = 60;
export const START_POWER = 0.45;
export const HOUSE_STYLES: HouseStyle[] = ['cottage', 'tall', 'cabin'];
export const WALL_COLORS = ['#f6d7a7', '#f4b6a6', '#b9d7ea', '#d7e8b5', '#f3e3f0', '#ffe08a'];
export const ROADS = [-24, -8, 8, 24];
export const MAP_HALF = 40;

/** Power grows with the square root of points swallowed. */
/** Fast early growth that levels off, so every storm feels big but nobody flattens everything. */
export const powerFor = (score: number) => START_POWER + 1.15 * Math.log(1 + score / 60);

/** Swallow radius and speed level off so big storms stay steerable. */
export const radiusFor = (power: number) => 0.6 + Math.min(power, 4.8) * 0.6;
export const speedFor = (power: number) => 5.2 + Math.min(power, 4.5) * 0.85;

export const tierFor = (power: number) => {
  let t = TIERS[0]!;
  for (const x of TIERS) if (power >= x.min) t = x;
  return t;
};

// ---------- days ----------

const EPOCH = Date.UTC(2026, 11, 1); // Funnelburg #1 is 2026-12-01 (UTC)
const DAY_MS = 86_400_000;

/** Day number (1-based) for a timestamp, in UTC. */
export const dayNumber = (now = Date.now()) => Math.floor((now - EPOCH) / DAY_MS) + 1;

export type Corner = { name: string; x: number; z: number };
export const CORNERS: Corner[] = [
  { name: 'north-west', x: -39, z: -39 },
  { name: 'north-east', x: 39, z: -39 },
  { name: 'south-east', x: 39, z: 39 },
  { name: 'south-west', x: -39, z: 39 },
];

/** Where the storm forms on a given day. Builders see tomorrow's in advance. */
export const stormStart = (day: number): Corner => CORNERS[((day * 7) % 4 + 4) % 4]!;

// ---------- deterministic town ----------

export const rng = (seed: number) => {
  let s = (Math.abs(Math.floor(seed)) % 2147483646) + 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};

const BLOCKS = [-32, -16, 0, 16, 32];
const CORNER_OFFSETS: [number, number][] = [
  [-3, -3],
  [3, -3],
  [-3, 3],
  [3, 3],
];

const isSpecial = (bx: number, bz: number) =>
  (bx === 0 && bz === 0) ||
  (bx === -32 && bz === 32) ||
  (bx === -16 && bz === 32) ||
  (bx === 32 && bz === -32);

export type Plot = { id: string; x: number; z: number };

/** Every buildable house plot in town. */
export const PLOTS: Plot[] = (() => {
  const out: Plot[] = [];
  for (const bx of BLOCKS)
    for (const bz of BLOCKS) {
      if (isSpecial(bx, bz)) continue;
      CORNER_OFFSETS.forEach(([a, b], i) =>
        out.push({ id: `p${bx}_${bz}_${i}`, x: bx + a, z: bz + b })
      );
    }
  return out;
})();

export const PLOT_BY_ID = new Map(PLOTS.map((p) => [p.id, p]));

/**
 * Builds the town for a day. Player houses take their plots; the rest of the
 * town is generated from the day number so everyone gets the same town.
 */
export const buildTown = (day: number, plots: Record<string, PlotOwner>): Thing[] => {
  const rnd = rng(day * 9973 + 17);
  const out: Thing[] = [];
  let n = 0;
  // Everything stays inside the area the storm can reach (it is held within MAP_HALF).
  const inMap = (v: number) => Math.max(-(MAP_HALF - 1), Math.min(MAP_HALF - 1, v));
  const add = (k: Kind, x: number, z: number, r = 0, extra: Partial<Thing> = {}) =>
    out.push({ id: `${k[0]}${n++}`, k, x: round(inMap(x)), z: round(inMap(z)), r: round(r), v: Math.floor(rnd() * 1000), ...extra });

  for (const bx of BLOCKS)
    for (const bz of BLOCKS) {
      if (bx === 0 && bz === 0) {
        add('hall', 0, 0);
        for (let i = 0; i < 8; i++) add('bin', -3 + rnd() * 6, 3.4 + rnd() * 1.4);
        continue;
      }
      if ((bx === -32 && bz === 32) || (bx === -16 && bz === 32)) {
        add('barn', bx, bz - 2.5, rnd() < 0.5 ? 0 : Math.PI / 2);
        for (let i = 0; i < 12; i++) add('cow', bx - 5 + rnd() * 10, bz + 1.5 + rnd() * 4, rnd() * 6.28);
        continue;
      }
      if (bx === 32 && bz === -32) {
        add('tower', bx, bz);
        for (let i = 0; i < 6; i++) add('tree', bx - 5 + rnd() * 10, bz + 3 + rnd() * 3);
        continue;
      }
      CORNER_OFFSETS.forEach(([a, b], i) => {
        const id = `p${bx}_${bz}_${i}`;
        const owner = plots[id];
        const roll = rnd();
        const rot = Math.floor(rnd() * 4) * (Math.PI / 2);
        if (owner) add('house', bx + a, bz + b, rot, { plot: id, owner });
        else if (roll < 0.72) add('house', bx + a, bz + b, rot, { plot: id });
        else add('tree', bx + a, bz + b);
        if (rnd() < 0.7) add('bin', bx + a + 1.6, bz + b + 1.4);
      });
      for (let i = 0; i < 4; i++) add('tree', bx - 5.5 + rnd() * 11, bz + (rnd() < 0.5 ? -5.8 : 5.8));
    }
  // Roadside litter so a tiny storm always has something to eat.
  for (const r of ROADS)
    for (let p = -38; p <= 38; p += 5)
      for (const side of [-2.2, 2.2]) {
        if (rnd() < 0.45) add(rnd() < 0.5 ? 'gnome' : 'hay', r + side, p + rnd() * 2, rnd() * 6.28);
        if (rnd() < 0.45) add(rnd() < 0.5 ? 'gnome' : 'bin', p + rnd() * 2, r + side, rnd() * 6.28);
      }
  // A snack trail where each day's storm is born.
  for (const c of CORNERS)
    for (let i = 0; i < 24; i++) {
      const a = rnd() * 6.28, d = 1.2 + rnd() * 8;
      add(i % 3 ? 'gnome' : 'hay', c.x * 0.95 + Math.cos(a) * d, c.z * 0.95 + Math.sin(a) * d, rnd() * 6.28);
    }
  for (const r of ROADS)
    for (let i = 0; i < 4; i++) {
      const p = -36 + rnd() * 72;
      if (rnd() < 0.5) add('car', r + (rnd() < 0.5 ? -0.7 : 0.7), p, 0);
      else add('car', p, r + (rnd() < 0.5 ? -0.7 : 0.7), Math.PI / 2);
    }
  return out;
};

const round = (x: number) => Math.round(x * 100) / 100;

export const totalPoints = (town: Thing[]) => town.reduce((s, t) => s + KINDS[t.k].pts, 0);

/**
 * Replays a storm's swallow order and checks that every item was small enough
 * for the storm at that moment. Returns null when the sequence is impossible.
 */
export const scoreStorm = (town: Thing[], seq: string[]) => {
  const byId = new Map(town.map((t) => [t.id, t]));
  const seen = new Set<string>();
  let score = 0;
  for (const id of seq) {
    const t = byId.get(id);
    if (!t || seen.has(id)) return null;
    if (KINDS[t.k].size > powerFor(score) + 1e-9) return null;
    seen.add(id);
    score += KINDS[t.k].pts;
  }
  const total = totalPoints(town);
  return { score, pct: total ? Math.round((score / total) * 100) : 0, tier: tierFor(powerFor(score)).name, swallowed: seen };
};

// ---------- storm map ----------

/** The storm map is a HEAT_N x HEAT_N grid laid over the town. */
export const HEAT_N = 28;
const HEAT_SPAN = MAP_HALF * 2 + 4;

export const heatCell = (x: number, z: number) => {
  const cx = Math.floor(((x + HEAT_SPAN / 2) / HEAT_SPAN) * HEAT_N);
  const cz = Math.floor(((z + HEAT_SPAN / 2) / HEAT_SPAN) * HEAT_N);
  if (cx < 0 || cz < 0 || cx >= HEAT_N || cz >= HEAT_N) return -1;
  return cz * HEAT_N + cx;
};

/** Centre of a heat cell in world units. */
export const heatCenter = (cell: number) => {
  const s = HEAT_SPAN / HEAT_N;
  return { x: -HEAT_SPAN / 2 + ((cell % HEAT_N) + 0.5) * s, z: -HEAT_SPAN / 2 + (Math.floor(cell / HEAT_N) + 0.5) * s };
};

/**
 * Cells a storm passed through (each counted once per storm), from a path of
 * [x, z, x, z, ...] samples. Fills the gaps between samples so fast storms leave no holes.
 */
export const pathCells = (path: number[]) => {
  const out = new Set<number>();
  for (let i = 0; i + 1 < path.length; i += 2) {
    const x = Number(path[i]), z = Number(path[i + 1]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    const px = i >= 2 ? Number(path[i - 2]) : x, pz = i >= 2 ? Number(path[i - 1]) : z;
    const steps = Math.max(1, Math.ceil(Math.hypot(x - px, z - pz) / 1.5));
    for (let s = 1; s <= steps; s++) {
      const c = heatCell(px + ((x - px) * s) / steps, pz + ((z - pz) * s) / steps);
      if (c >= 0) out.add(c);
    }
  }
  return [...out];
};

/** The calmest quarter of town on a storm map: a tip for builders. */
export const calmestCorner = (heat: Record<string, number>) => {
  const sums = [0, 0, 0, 0];
  for (const [cell, n] of Object.entries(heat)) {
    const { x, z } = heatCenter(Number(cell));
    const q = z < 0 ? (x < 0 ? 0 : 1) : x < 0 ? 3 : 2;
    sums[q]! += n;
  }
  // index order matches CORNERS: north-west, north-east, south-east, south-west
  let best = 0;
  sums.forEach((s, i) => (s < sums[best]! ? (best = i) : 0));
  return CORNERS[best]!.name;
};

// ---------- ranked storm verification ----------

/** The client samples the storm's position at least this often (ms). */
export const TRACK_MS = 250;

/** How close the storm must be to swallow something, at a given power (same rule the client uses). */
export const reachFor = (power: number, size: number) => radiusFor(power) * (power < 2 ? 1.75 : 1.2) + size * 0.3;

export type StormRun = {
  /** Object ids in swallow order. */
  seq: string[];
  /** Milliseconds since the storm began, one per swallowed object. */
  times: number[];
  /** Flattened [t, x, z, t, x, z, ...] samples of the storm's position. */
  track: number[];
};

/**
 * Replays a ranked storm and checks it could really have happened: it starts at the day's
 * corner, lasts a full storm, never moves faster than the storm's speed at that moment, and is
 * close enough (and big enough) to everything it swallows. Returns the score, or a reason it failed.
 */
export const verifyStorm = (town: Thing[], start: Corner, run: StormRun) => {
  const { seq, times, track } = run;
  const fail = (reason: string) => ({ ok: false as const, reason });
  if (!Array.isArray(seq) || !Array.isArray(times) || !Array.isArray(track)) return fail('missing data');
  if (seq.length !== times.length || seq.length > 2000) return fail('swallow list mismatch');
  const n = track.length / 3;
  const minSamples = (STORM_SECONDS * 1000 * 0.9) / 1500;
  if (!Number.isInteger(n) || n < minSamples || n > 4000) return fail('bad track length');
  const T: number[] = [], X: number[] = [], Z: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = Number(track[i * 3]), x = Number(track[i * 3 + 1]), z = Number(track[i * 3 + 2]);
    if (![t, x, z].every(Number.isFinite) || Math.abs(x) > MAP_HALF + 1 || Math.abs(z) > MAP_HALF + 1) return fail('bad track sample');
    T.push(t); X.push(x); Z.push(z);
  }
  if (T[0]! > 1000 || Math.hypot(X[0]! - start.x, Z[0]! - start.z) > 3) return fail('storm did not start at the corner');
  const end = T[n - 1]!;
  if (end < STORM_SECONDS * 1000 * 0.95 || end > STORM_SECONDS * 1000 + 5000) return fail('storm length is wrong');

  const byId = new Map(town.map((t) => [t.id, t]));
  const seen = new Set<string>();
  // Score as a function of time, from the swallow timestamps.
  for (let k = 1; k < times.length; k++) if (!(Number(times[k]) >= Number(times[k - 1]))) return fail('swallows out of order');
  let k = 0, score = 0;
  const scoreAt = (t: number) => {
    while (k < seq.length && Number(times[k]) <= t) {
      const o = byId.get(seq[k]!);
      if (o) score += KINDS[o.k].pts;
      k++;
    }
    return score;
  };
  for (let i = 1; i < n; i++) {
    const dt = T[i]! - T[i - 1]!;
    if (!(dt > 0) || dt > 1500) return fail('track has a gap');
    const p = powerFor(scoreAt(T[i]!));
    const maxStep = (speedFor(p) * dt) / 1000 * 1.25 + 0.5;
    if (Math.hypot(X[i]! - X[i - 1]!, Z[i]! - Z[i - 1]!) > maxStep) return fail('storm moved too fast');
  }
  // Each swallow: where was the storm at that moment, and could it reach the object?
  let j = 0, total = 0;
  for (let s = 0; s < seq.length; s++) {
    const o = byId.get(seq[s]!);
    const t = Number(times[s]);
    if (!o || seen.has(o.id)) return fail('unknown or repeated object');
    if (t < 0 || t > end + TRACK_MS * 2) return fail('swallow outside the storm');
    const p = powerFor(total);
    if (KINDS[o.k].size > p + 1e-9) return fail('object too big for the storm');
    while (j < n - 2 && T[j + 1]! < t) j++;
    const span = Math.max(1, T[j + 1]! - T[j]!);
    const f = Math.min(1, Math.max(0, (t - T[j]!) / span));
    const px = X[j]! + (X[j + 1]! - X[j]!) * f, pz = Z[j]! + (Z[j + 1]! - Z[j]!) * f;
    if (Math.hypot(o.x - px, o.z - pz) > reachFor(p, KINDS[o.k].size) + 1.5) return fail('storm was too far away');
    seen.add(o.id);
    total += KINDS[o.k].pts;
  }
  const all = totalPoints(town);
  return { ok: true as const, score: total, pct: all ? Math.round((total / all) * 100) : 0, tier: tierFor(powerFor(total)).name, swallowed: seen, route: X.flatMap((x, i) => (i % 2 ? [] : [Math.round(x), Math.round(Z[i]!)])) };
};

/** Which quarter of town a point is in (matches CORNERS names). */
export const quarterOf = (x: number, z: number) => CORNERS[z < 0 ? (x < 0 ? 0 : 1) : x < 0 ? 3 : 2]!.name;

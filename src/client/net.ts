import type { BuildRequest, BuildResponse, InitResponse, MapResponse, ShareResponse, StormRequest, StormResult, TomorrowResponse } from '../shared/api';
import { buildTown, dayNumber, pathCells, rng, scoreStorm, stormStart, verifyStorm, type PlotOwner } from '../shared/game';

/** `?mock` runs the game against an in-browser fake server, for local testing outside Reddit. */
const MOCK = typeof location !== 'undefined' && new URLSearchParams(location.search).has('mock');

export class ApiError extends Error {}

const call = async <T>(path: string, body?: unknown): Promise<T> => {
  if (MOCK) return mock<T>(path, body);
  const res = await fetch(`/api/${path}`, body === undefined
    ? { method: 'GET' }
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = data && typeof data === 'object' && 'message' in data ? String(data.message) : `Request failed (${res.status})`;
    throw new ApiError(msg);
  }
  return data as T;
};

export const api = {
  init: () => call<InitResponse>('init'),
  start: () => call<{ ok: boolean }>('start', {}),
  storm: (run: StormRequest) => call<StormResult>('storm', run),
  map: () => call<MapResponse>('map'),
  tomorrow: () => call<TomorrowResponse>('tomorrow'),
  build: (req: BuildRequest) => call<BuildResponse>('build', req),
  share: (note: string) => call<ShareResponse>('share', { note }),
};

// ---------- mock server (local testing only) ----------

const NAMES = ['maple_syrup_42', 'cloudwatcher', 'BarnOwlBob', 'quietkettle', 'tornado_tina', 'pixel_farmer', 'ZestyLemon', 'nightbus', 'GrandmaGuts', 'sofa_king'];
const mockDay = dayNumber();
const mockPlots: Record<number, Record<string, PlotOwner>> = { [mockDay]: {}, [mockDay + 1]: {} };
const seedPlots = (d: number, n: number) => {
  const ids = ['p-32_-32_1', 'p16_16_2', 'p-16_0_3', 'p32_0_0', 'p0_-16_1', 'p-32_16_2', 'p16_-32_0', 'p32_32_3', 'p0_16_0', 'p-16_-16_2'];
  ids.slice(0, n).forEach((id, i) => (mockPlots[d]![id] = { o: NAMES[i]!, s: (['cottage', 'tall', 'cabin'] as const)[i % 3]!, c: i % 6 }));
};
seedPlots(mockDay, 10);
seedPlots(mockDay + 1, 4);
mockPlots[mockDay]!['p16_0_1'] = { o: 'you', s: 'tall', c: 2 };
let mockPlayed: StormResult | null = null;
let mockPath: number[] = [];
// 57 fake storms wandering out from the day's corner, so the local storm map has something to show.
const mockHeat: Record<string, number> = {};
{
  const r = rng(42);
  for (let s = 0; s < 57; s++) {
    // Every storm on a day forms in the same corner, so heat piles up there and fades with distance.
    const c = stormStart(mockDay);
    let x = c.x, z = c.z, a = Math.atan2(-z, -x) + (r() - 0.5) * 1.2;
    const path: number[] = [];
    const steps = 30 + Math.floor(r() * r() * 110);
    for (let i = 0; i < steps; i++) {
      a += (r() - 0.5) * 0.9;
      x = Math.max(-40, Math.min(40, x + Math.cos(a) * 1.6));
      z = Math.max(-40, Math.min(40, z + Math.sin(a) * 1.6));
      path.push(Math.round(x), Math.round(z));
    }
    for (const cell of pathCells(path)) mockHeat[cell] = (mockHeat[cell] ?? 0) + 1;
  }
}
let mockMine: string | null = null;

const mock = async <T>(path: string, body?: unknown): Promise<T> => {
  await new Promise((r) => setTimeout(r, 150));
  const out = (x: unknown) => x as T;
  if (path === 'init')
    return out({
      type: 'init', day: mockDay, username: 'you', plots: mockPlots[mockDay]!, storms: 57, builders: Object.keys(mockPlots[mockDay]!).length,
      played: mockPlayed, streak: 3,
      houseToday: { day: mockDay, plot: 'p16_0_1', storms: 57, hits: 16, firstBy: 'tornado_tina' },
      houseTomorrow: mockMine,
      leaderboard: [
        { name: 'tornado_tina', score: 3120, tier: 'F5', pct: 71 }, { name: 'nightbus', score: 2650, tier: 'F5', pct: 60 },
        { name: 'ZestyLemon', score: 1810, tier: 'F4', pct: 41 }, { name: 'quietkettle', score: 960, tier: 'F3', pct: 22 },
      ],
      survivors: [{ name: 'BarnOwlBob', storms: 57, hits: 2 }, { name: 'maple_syrup_42', storms: 57, hits: 5 }, { name: 'you', storms: 57, hits: 16 }],
    } satisfies InitResponse);
  if (path === 'start') return out({ ok: true });
  if (path === 'storm') {
    const run = body as StormRequest;
    const v = verifyStorm(buildTown(mockDay, mockPlots[mockDay]!), stormStart(mockDay), run);
    if (!v.ok) throw new ApiError(`That storm could not be verified (${v.reason}).`);
    mockPath = v.route;
    for (const cell of pathCells(v.route)) mockHeat[cell] = (mockHeat[cell] ?? 0) + 1;
    const seq = run.seq;
    const town = buildTown(mockDay, mockPlots[mockDay]!);
    const s = scoreStorm(town, seq);
    if (!s) throw new ApiError('That storm could not be verified.');
    const victims = town.filter((t) => t.owner && s.swallowed.has(t.id)).map((t) => t.owner!.o);
    mockPlayed = { score: s.score, pct: s.pct, tier: s.tier, rank: s.score > 3120 ? 1 : s.score > 1810 ? 3 : 5, players: 58, victims, streak: 4 };
    return out(mockPlayed);
  }
  if (path === 'tomorrow') return out({ type: 'tomorrow', day: mockDay + 1, taken: mockPlots[mockDay + 1]!, mine: mockMine } satisfies TomorrowResponse);
  if (path === 'build') {
    const b = body as BuildRequest;
    if (mockMine || mockPlots[mockDay + 1]![b.plot]) return out({ type: 'build', ok: false, message: 'That plot was just taken.' });
    mockPlots[mockDay + 1]![b.plot] = { o: 'you', s: b.style, c: b.color };
    mockMine = b.plot;
    return out({ type: 'build', ok: true, message: 'Your house is built. Come back tomorrow to see if it survives!', plot: b.plot });
  }
  if (path === 'map') return out({ type: 'map', day: mockDay, storms: 57 + (mockPlayed ? 1 : 0), heat: mockHeat, mine: mockPath } satisfies MapResponse);
  if (path === 'share') return out({ type: 'share', ok: true, message: 'Posted to storm reports!' });
  throw new ApiError('unknown mock path');
};

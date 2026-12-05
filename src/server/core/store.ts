import { redis } from '@devvit/web/server';
import type { PlotOwner } from '../../shared/game';
import type { LeaderEntry, MyHouse, StormResult } from '../../shared/api';

// Redis layout (Devvit Redis is already scoped to each subreddit install):
//   day:{d}:plots    hash  plotId -> PlotOwner JSON (houses built for day d)
//   day:{d}:owners   hash  username -> plotId
//   day:{d}:hits     hash  plotId -> storms that flattened it
//   day:{d}:first    hash  plotId -> first destroyer
//   day:{d}:lock     hash  username -> 1 once their ranked storm is claimed (one per day)
//   day:{d}:start:{name} string server time their ranked storm started
//   day:{d}:heat     hash  heat cell -> storms that passed through it (storm map)
//   day:{d}:path     hash  username -> that player's own path, for drawing it on the map
//   day:{d}:storms   string ranked storms played on day d
//   day:{d}:lb       zset  username -> score
//   day:{d}:played   hash  username -> StormResult JSON
//   day:{d}:post     string postId,   post:{postId} -> day
//   day:{d}:pinned   string comment id of the pinned storm-report comment
//   user:{name}      hash  streak, last, best

const k = {
  plots: (d: number) => `day:${d}:plots`,
  owners: (d: number) => `day:${d}:owners`,
  hits: (d: number) => `day:${d}:hits`,
  lock: (d: number) => `day:${d}:lock`,
  start: (d: number, name: string) => `day:${d}:start:${name}`,
  heat: (d: number) => `day:${d}:heat`,
  path: (d: number) => `day:${d}:path`,
  first: (d: number) => `day:${d}:first`,
  storms: (d: number) => `day:${d}:storms`,
  lb: (d: number) => `day:${d}:lb`,
  played: (d: number) => `day:${d}:played`,
  post: (d: number) => `day:${d}:post`,
  pinned: (d: number) => `day:${d}:pinned`,
  postDay: (postId: string) => `post:${postId}`,
  user: (name: string) => `user:${name}`,
};

const parse = <T>(s: string | undefined | null): T | null => {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
};

export const getPlots = async (d: number) => {
  const raw = await redis.hGetAll(k.plots(d));
  const out: Record<string, PlotOwner> = {};
  for (const [id, v] of Object.entries(raw)) {
    const p = parse<PlotOwner>(v);
    if (p) out[id] = p;
  }
  return out;
};

export const getOwnerPlot = async (d: number, name: string) => (await redis.hGet(k.owners(d), name)) ?? null;

/**
 * Claims a plot for a player. Race-safe without a transaction: the player's owner slot is
 * reserved first (HSETNX), so two concurrent claims by one player cannot both win, and the
 * reservation is rolled back if the plot itself turns out to be taken.
 */
export const claimPlot = async (d: number, name: string, plot: string, owner: PlotOwner) => {
  if (!(await redis.hSetNX(k.owners(d), name, plot))) return false;
  if (await redis.hSetNX(k.plots(d), plot, JSON.stringify(owner))) return true;
  await redis.hDel(k.owners(d), [name]);
  return false;
};

/** Server-side clock for ranked storms: when this player's storm started. */
export const markStormStart = (d: number, name: string, now: number) =>
  redis.set(k.start(d, name), String(now), { expiration: new Date(now + 20 * 60_000) });
export const getStormStart = async (d: number, name: string) => {
  const v = await redis.get(k.start(d, name));
  return v ? Number(v) : null;
};

/**
 * One ranked storm per player per day. HSETNX makes this atomic, so concurrent submissions
 * cannot both reach the shared totals (storm count, house damage, heat map).
 */
export const claimStormSlot = async (d: number, name: string) => (await redis.hSetNX(k.lock(d), name, '1')) === 1;

export const getPlayed = async (d: number, name: string) => parse<StormResult>(await redis.hGet(k.played(d), name));

export const getStorms = async (d: number) => Number((await redis.get(k.storms(d))) ?? 0);

export const getStreak = async (name: string) => Number((await redis.hGet(k.user(name), 'streak')) ?? 0);

/** Records a ranked storm. Updates house damage, leaderboard and streak. */
export const recordStorm = async (
  d: number,
  name: string,
  score: number,
  pct: number,
  tier: string,
  flattenedPlots: string[],
  victims: string[]
): Promise<StormResult> => {
  await redis.incrBy(k.storms(d), 1);
  for (const plot of flattenedPlots) {
    await redis.hIncrBy(k.hits(d), plot, 1);
    await redis.hSetNX(k.first(d), plot, name);
  }
  await redis.zAdd(k.lb(d), { member: name, score });

  const user = await redis.hGetAll(k.user(name));
  const last = Number(user.last ?? 0);
  let streak = Number(user.streak ?? 0);
  // Only a newer day moves the streak; replaying an older day's post never breaks it.
  if (d > last) {
    streak = last === d - 1 ? streak + 1 : 1;
    await redis.hSet(k.user(name), {
      streak: String(streak),
      last: String(d),
      best: String(Math.max(streak, Number(user.best ?? 0))),
    });
  }

  const players = await redis.zCard(k.lb(d));
  const above = await redis.zRange(k.lb(d), score + 1, '+inf', { by: 'score' });
  const result: StormResult = { score, pct, tier, rank: above.length + 1, players, victims, streak };
  await redis.hSet(k.played(d), { [name]: JSON.stringify({ ...result, pct, tier }) });
  return result;
};

export const getLeaderboard = async (d: number, n = 10): Promise<LeaderEntry[]> => {
  const rows = await redis.zRange(k.lb(d), 0, n - 1, { by: 'rank', reverse: true });
  const out: LeaderEntry[] = [];
  for (const r of rows) {
    const p = await getPlayed(d, r.member);
    out.push({ name: r.member, score: r.score, tier: p?.tier ?? '', pct: p?.pct ?? 0 });
  }
  return out;
};

export const getMyHouse = async (d: number, name: string): Promise<MyHouse | null> => {
  const plot = await getOwnerPlot(d, name);
  if (!plot) return null;
  const [hits, first, storms] = await Promise.all([
    redis.hGet(k.hits(d), plot),
    redis.hGet(k.first(d), plot),
    getStorms(d),
  ]);
  return { day: d, plot, storms, hits: Number(hits ?? 0), firstBy: first ?? null };
};

/** Houses that survived the most storms today. */
export const getSurvivors = async (d: number, n = 5) => {
  const [owners, hits, storms] = await Promise.all([
    redis.hGetAll(k.owners(d)),
    redis.hGetAll(k.hits(d)),
    getStorms(d),
  ]);
  return Object.entries(owners)
    .map(([name, plot]) => ({ name, storms, hits: Number(hits[plot] ?? 0) }))
    .sort((a, b) => a.hits - b.hits || a.name.localeCompare(b.name))
    .slice(0, n);
};

export const setPostDay = async (d: number, postId: string) => {
  await redis.set(k.post(d), postId);
  await redis.set(k.postDay(postId), String(d));
};
export const getPostForDay = async (d: number) => (await redis.get(k.post(d))) ?? null;
export const getDayForPost = async (postId: string) => {
  const v = await redis.get(k.postDay(postId));
  return v ? Number(v) : null;
};
export const setPinned = (d: number, commentId: string) => redis.set(k.pinned(d), commentId);
export const getPinned = async (d: number) => (await redis.get(k.pinned(d))) ?? null;

/** Adds one storm's route to the day's shared storm map. */
export const addToHeat = async (d: number, name: string, cells: number[], path: number[]) => {
  await Promise.all(cells.map((c) => redis.hIncrBy(k.heat(d), String(c), 1)));
  await redis.hSet(k.path(d), { [name]: JSON.stringify(path) });
};

export const getHeat = async (d: number) => {
  const raw = await redis.hGetAll(k.heat(d));
  const out: Record<string, number> = {};
  for (const [c, v] of Object.entries(raw)) out[c] = Number(v);
  return out;
};

export const getPath = async (d: number, name: string) => parse<number[]>(await redis.hGet(k.path(d), name)) ?? [];

export const unlock = (key: string) => redis.del(`lock:${key}`);

/** Short-lived lock (SET NX with expiry) so concurrent scheduler and menu runs don't duplicate work. */
export const tryLock = async (key: string, seconds: number) => {
  try {
    return (await redis.set(`lock:${key}`, '1', { nx: true, expiration: new Date(Date.now() + seconds * 1000) })) === 'OK';
  } catch {
    return false;
  }
};

import { Hono } from 'hono';
import type { Context as HonoContext } from 'hono';
import { context, reddit } from '@devvit/web/server';
import {
  HOUSE_STYLES,
  PLOT_BY_ID,
  STORM_SECONDS,
  WALL_COLORS,
  buildTown,
  quarterOf,
  stormStart,
  verifyStorm,
  pathCells,
  dayNumber,
} from '../../shared/game';
import type {
  BuildRequest,
  BuildResponse,
  ErrorResponse,
  BoardResponse,
  InitResponse,
  MapResponse,
  ShareResponse,
  StormRequest,
  StormResult,
  TomorrowResponse,
} from '../../shared/api';
import {
  addToHeat,
  claimPlot,
  claimStormSlot,
  getStormStart,
  markStormStart,
  getHeat,
  getPath,
  getDayForPost,
  getHouseBoard,
  getPostForDay,
  getStormBoard,
  getMyHouse,
  getOwnerPlot,
  getPinned,
  getPlayed,
  getPlots,
  getStorms,
  getStreak,
  recordStorm,
} from '../core/store';

export const api = new Hono();

const fail = (c: HonoContext, message: string, status: 400 | 401 | 409 = 400) =>
  c.json<ErrorResponse>({ status: 'error', message }, status);

/** Journeys: lets Reddit's Games tab show starts, completions and streaks. */
const progress = (c: HonoContext, state: 'STARTED' | 'COMPLETED') => c.header('x-devvit-user-progress', state);

/** The town day a post shows. */
const postDay = async () => {
  const fromData = context.postData?.day;
  if (typeof fromData === 'number') return fromData;
  if (context.postId) {
    const d = await getDayForPost(context.postId);
    if (d) return d;
  }
  return dayNumber();
};

/**
 * The signed-in player. Reddit sends the username with each request (context.username);
 * the API lookup is a fallback. Null means a logged-out visitor.
 */
const username = async () => {
  if (context.username) return context.username;
  try {
    return (await reddit.getCurrentUsername()) ?? null;
  } catch (err) {
    console.error('Could not look up the current user', err);
    return null;
  }
};

/** Logged-out visitors are timed by their Reddit visitor id until they sign in. */
const visitorKey = () => (context.loid ? `anon:${context.loid}` : null);

/** Next town: the scheduler posts at 00:02 UTC. */
const nextTownAt = (now = Date.now()) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 2);
};

const permalink = (postId: string) => `https://www.reddit.com/r/${context.subredditName}/comments/${postId.replace(/^t3_/, '')}`;

const board = async (day: number, name: string | null): Promise<BoardResponse> => {
  const [storms, houses] = await Promise.all([getStormBoard(day, name), getHouseBoard(day, name)]);
  return { type: 'board', day, storms, houses };
};

api.get('/init', async (c) => {
  try {
    const [day, name] = await Promise.all([postDay(), username()]);
    const current = dayNumber();
    const [plots, storms, boards, todayPost] = await Promise.all([
      getPlots(day),
      getStorms(day),
      board(day, name),
      day === current ? Promise.resolve(null) : getPostForDay(current),
    ]);
    const [played, streak, houseToday, houseReport, houseTomorrow] = name
      ? await Promise.all([
          getPlayed(day, name),
          getStreak(name),
          getMyHouse(day, name),
          getMyHouse(current, name),
          getOwnerPlot(current + 1, name),
        ])
      : [null, 0, null, null, null];
    const visitor = visitorKey();
    const canSaveTrial = Boolean(name && !played && visitor && (await getStormStart(day, visitor)));
    return c.json<InitResponse>({
      type: 'init',
      day,
      username: name,
      plots,
      storms,
      builders: Object.keys(plots).length,
      played,
      streak,
      houseToday,
      houseTomorrow,
      board: boards,
      current,
      todayUrl: todayPost ? permalink(todayPost) : null,
      houseReport,
      nextTownAt: nextTownAt(),
      canSaveTrial,
    });
  } catch (err) {
    console.error('init failed', err);
    return fail(c, 'Could not load today’s town.');
  }
});

api.get('/board', async (c) => {
  const [day, name] = await Promise.all([postDay(), username()]);
  return c.json<BoardResponse>(await board(day, name));
});

api.post('/start', async (c) => {
  const [name, day] = await Promise.all([username(), postDay()]);
  const now = Date.now();
  // Only an unplayed day is timed; restarting cannot reset the clock forward.
  if (name && !(await getPlayed(day, name))) await markStormStart(day, name, now);
  // Logged-out visitors can try a storm and save it after signing in with Reddit.
  const visitor = visitorKey();
  if (!name && visitor) await markStormStart(day, visitor, now);
  progress(c, 'STARTED');
  return c.json({ type: 'start', ok: true });
});

api.post('/storm', async (c) => {
  const name = await username();
  if (!name) return fail(c, 'Sign in with Reddit to save this storm.', 401);
  const day = await postDay();
  if (await getPlayed(day, name)) return fail(c, 'You already stormed this town today. Practice runs are unlimited.', 409);

  const body = await c.req.json<StormRequest>().catch(() => null);
  if (!body || !Array.isArray(body.seq) || !Array.isArray(body.times) || !Array.isArray(body.track)) return fail(c, 'Bad storm data.');

  // Timing comes from the server's clock, never the client's.
  const visitor = visitorKey();
  const started = (await getStormStart(day, name)) ?? (visitor ? await getStormStart(day, visitor) : null);
  if (!started) return fail(c, 'Start a ranked storm before submitting one.');
  const elapsed = Date.now() - started;
  if (elapsed < STORM_SECONDS * 1000 * 0.9) return fail(c, 'That storm ended too early.');
  if (elapsed > 15 * 60_000) return fail(c, 'That storm took too long. Start a new one.');

  // Replay the run: start corner, speed limits, reach and growth for every swallow.
  const town = buildTown(day, await getPlots(day));
  const v = verifyStorm(town, stormStart(day), { seq: body.seq.map(String), times: body.times.map(Number), track: body.track.map(Number) });
  if (!v.ok) return fail(c, `That storm could not be verified (${v.reason}).`);

  // Claim the day's single ranked slot atomically before touching any shared totals.
  if (!(await claimStormSlot(day, name))) return fail(c, 'You already stormed this town today. Practice runs are unlimited.', 409);

  const flattened = town.filter((t) => t.plot && t.owner && v.swallowed.has(t.id));
  const victims = [...new Set(flattened.map((t) => t.owner!.o).filter((o) => o !== name))];
  const result = await recordStorm(day, name, v.score, v.pct, v.tier, flattened.map((t) => t.plot!), victims.slice(0, 50));
  await addToHeat(day, name, pathCells(v.route), v.route);
  progress(c, 'COMPLETED');
  return c.json<StormResult>(result);
});

api.get('/tomorrow', async (c) => {
  const name = await username();
  const day = dayNumber() + 1;
  const [taken, mine] = await Promise.all([getPlots(day), name ? getOwnerPlot(day, name) : null]);
  return c.json<TomorrowResponse>({ type: 'tomorrow', day, taken, mine });
});

api.post('/build', async (c) => {
  const name = await username();
  if (!name) return fail(c, 'Log in to build a house.', 401);
  const body = await c.req.json<BuildRequest>();
  if (!PLOT_BY_ID.has(body.plot)) return fail(c, 'That plot does not exist.');
  if (!HOUSE_STYLES.includes(body.style)) return fail(c, 'Unknown house style.');
  const color = Math.max(0, Math.min(WALL_COLORS.length - 1, Math.floor(Number(body.color) || 0)));
  const day = dayNumber() + 1;
  const ok = await claimPlot(day, name, body.plot, { o: name, s: body.style, c: color });
  return c.json<BuildResponse>(
    ok
      ? { type: 'build', ok: true, message: 'Your house is built. Come back tomorrow to see if it survives!', plot: body.plot }
      : { type: 'build', ok: false, message: 'That plot was just taken, or you already built for tomorrow.' }
  );
});

api.post('/share', async (c) => {
  const name = await username();
  if (!name) return fail(c, 'Log in to share.', 401);
  const day = await postDay();
  const [played, pinned, house] = await Promise.all([getPlayed(day, name), getPinned(day), getMyHouse(day, name)]);
  if (!played) return fail(c, 'Play today’s ranked storm first.');
  if (!pinned) return fail(c, 'Storm reports are not open on this post.');

  const { note } = await c.req.json<{ note?: string }>().catch(() => ({ note: '' }));
  const clean = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  const lines = [`🌪️ **${played.tier}** · flattened **${played.pct}%** of Funnelburg #${day}`];
  if (house) {
    const plot = PLOT_BY_ID.get(house.plot);
    const where = plot ? ` in the ${quarterOf(plot.x, plot.z)}` : '';
    lines.push(house.storms ? `🏠 Built${where}: survived **${house.storms - house.hits} of ${house.storms}** storms` : `🏠 Built${where}: no storms yet`);
  }
  if (played.victims.length) lines.push(`🏚️ Flattened ${played.victims.length} named ${played.victims.length === 1 ? 'house' : 'houses'}`);
  if (played.streak > 1) lines.push(`🔥 ${played.streak}-day streak`);
  if (clean) lines.push(`> ${clean}`);
  const text = lines.join('\n\n');

  try {
    await reddit.submitComment({ id: pinned as `t1_${string}`, text, runAs: 'USER' });
  } catch (err) {
    console.error('share as user failed, falling back to app', err);
    await reddit.submitComment({ id: pinned as `t1_${string}`, text: `u/${name}'s storm report\n\n${text}`, runAs: 'APP' });
  }
  return c.json<ShareResponse>({ type: 'share', ok: true, message: 'Posted to storm reports!' });
});

api.get('/map', async (c) => {
  const [day, name] = await Promise.all([postDay(), username()]);
  const [heat, storms, mine] = await Promise.all([getHeat(day), getStorms(day), name ? getPath(day, name) : []]);
  return c.json<MapResponse>({ type: 'map', day, storms, heat, mine });
});

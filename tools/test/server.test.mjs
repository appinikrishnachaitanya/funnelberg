import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, createDailyPost, fake, game } from './bundle.mjs';

const { state, context } = fake;
// A controllable clock: ranked storms are timed by the server.
let clock = Date.UTC(2026, 11, 5, 12);
Date.now = () => clock;
const today = game.dayNumber();

const req = async (path, body, user) => {
  if (user !== undefined) state.user = user;
  const res = await api.request(`/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json(), headers: res.headers };
};
const setDay = (d) => (context.postData = { day: d });
const plotsFor = async (d) => (d === today + 1 ? (await req('tomorrow')).json.taken : {});

/**
 * A storm that really plays: moves at most the storm's speed per tick and only swallows what is
 * in reach and small enough. `target` makes it head for one object as soon as it can swallow it.
 */
const simulate = (town, start, { target, seconds = 60, step = 250 } = {}) => {
  const left = new Map(town.map((t) => [t.id, t]));
  let x = start.x, z = start.z, score = 0;
  const seq = [], times = [], track = [];
  for (let t = 0; t <= seconds * 1000; t += step) {
    for (const o of [...left.values()]) {
      const p = game.powerFor(score), size = game.KINDS[o.k].size;
      if (size <= p && Math.hypot(o.x - x, o.z - z) <= game.reachFor(p, size)) {
        seq.push(o.id); times.push(t); score += game.KINDS[o.k].pts; left.delete(o.id);
      }
    }
    track.push(t, Math.round(x * 10) / 10, Math.round(z * 10) / 10);
    const p = game.powerFor(score);
    let goal = target && left.has(target) && game.KINDS[left.get(target).k].size <= p ? left.get(target) : null;
    if (!goal) {
      let best = -1;
      for (const o of left.values()) {
        if (game.KINDS[o.k].size > p) continue;
        const v = game.KINDS[o.k].pts / (Math.hypot(o.x - x, o.z - z) + 2) ** 2;
        if (v > best) { best = v; goal = o; }
      }
    }
    if (goal) {
      const d = Math.hypot(goal.x - x, goal.z - z), move = Math.min(d, (game.speedFor(p) * step) / 1000);
      if (d > 0) { x += ((goal.x - x) / d) * move; z += ((goal.z - z) / d) * move; }
      x = Math.max(-game.MAP_HALF, Math.min(game.MAP_HALF, x));
      z = Math.max(-game.MAP_HALF, Math.min(game.MAP_HALF, z));
    }
  }
  return { seq, times, track };
};
const runFor = async (d, opts) => simulate(game.buildTown(d, await plotsFor(d)), game.stormStart(d), opts);
/** start -> wait a full storm on the server clock -> submit */
const play = async (user, run, wait = 61_000) => {
  await req('start', {}, user);
  clock += wait;
  return req('storm', run, user);
};

test('daily post is created once, with a pinned storm-report comment', async () => {
  const a = await createDailyPost(today);
  const b = await createDailyPost(today);
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(b.id, a.id);
  assert.equal(state.posts.length, 1);
  const pinned = state.comments[0];
  assert.equal(pinned.runAs, 'APP');
  assert.equal(pinned.distinguished, true);
  assert.equal(pinned.sticky, true);
  context.postId = a.id;
});

test('a failed pinned comment is repaired by the next run, on the same post', async () => {
  state.failAppComment = true;
  const first = await createDailyPost(today + 30);
  assert.equal(first.created, true);
  assert.equal(first.pinned, false);
  state.failAppComment = false;
  const posts = state.posts.length;
  const second = await createDailyPost(today + 30);
  assert.equal(second.created, false);
  assert.equal(second.id, first.id);
  assert.equal(second.pinned, true);
  assert.equal(state.posts.length, posts, 'no duplicate post');
  assert.equal(state.comments.at(-1).parentId, first.id);
});

test('init works for a new player', async () => {
  setDay(today);
  const r = await req('init', undefined, 'alice');
  assert.equal(r.status, 200);
  assert.equal(r.json.day, today);
  assert.equal(r.json.played, null);
});

test('building: one house per player, even with concurrent claims; no double-booked plots', async () => {
  const [p0, p1, p2, p3] = game.PLOTS.map((p) => p.id);
  const both = await Promise.all([
    req('build', { plot: p0, style: 'tall', color: 2 }, 'alice'),
    req('build', { plot: p1, style: 'tall', color: 2 }, 'alice'),
  ]);
  assert.equal(both.filter((r) => r.json.ok).length, 1, 'only one of two simultaneous claims wins');
  let t = (await req('tomorrow', undefined, 'alice')).json;
  assert.equal(Object.values(t.taken).filter((o) => o.o === 'alice').length, 1, 'one house in town');
  assert.equal(t.taken[t.mine].o, 'alice', 'owner record matches the house');
  // Same plot, two players at once: one wins, and the loser's reservation is rolled back.
  const race = await Promise.all([
    req('build', { plot: p2, style: 'cabin', color: 1 }, 'bob'),
    req('build', { plot: p2, style: 'cabin', color: 3 }, 'carol'),
  ]);
  assert.equal(race.filter((r) => r.json.ok).length, 1);
  const loser = race[0].json.ok ? 'carol' : 'bob';
  const retry = await req('build', { plot: p3, style: 'cottage', color: 0 }, loser);
  assert.equal(retry.json.ok, true, 'the loser can still build elsewhere');
  assert.equal((await req('build', { plot: 'nope', style: 'cabin', color: 1 }, 'dave')).status, 400);
  assert.equal((await req('build', { plot: p3, style: 'castle', color: 1 }, 'dave')).status, 400);
});

test('forged storms are rejected, and do not use up the daily slot', async () => {
  setDay(today);
  const good = await runFor(today);
  // No start: the server has no clock for this player.
  assert.equal((await req('storm', good, 'mallory')).status, 400);
  // Finished too early by the server's clock.
  assert.equal((await play('mallory', good, 3_000)).status, 400);
  // Teleporting across town.
  const tele = structuredClone(good);
  tele.track[3 * 40 + 1] = 30; tele.track[3 * 40 + 2] = 30;
  assert.match((await play('mallory', tele)).json.message, /too fast/);
  // A storm that stands still at its corner, so only the swallow checks can fail.
  const start = game.stormStart(today);
  const still = [];
  for (let t = 0; t <= 60_000; t += 250) still.push(t, start.x, start.z);
  // Swallowing something on the far side of town.
  const town = game.buildTown(today, {});
  const far = town.filter((t) => t.k === 'gnome').sort((a, b) => Math.hypot(b.x - good.track[1], b.z - good.track[2]) - Math.hypot(a.x - good.track[1], a.z - good.track[2]))[0];
  assert.match((await play('mallory', { seq: [far.id], times: [500], track: still })).json.message, /too far/);
  // Town hall as a dust devil.
  const hall = town.find((t) => t.k === 'hall');
  assert.match((await play('mallory', { seq: [hall.id], times: [500], track: still })).json.message, /too big/);
  // Wrong starting corner.
  const moved = structuredClone(good);
  for (let i = 0; i < moved.track.length; i += 3) moved.track[i + 1] = -moved.track[i + 1];
  assert.match((await play('mallory', moved)).json.message, /corner|far|fast/);
  // After all that, a real run still counts.
  const ok = await play('mallory', good);
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});

test('a legal storm scores, ranks, sends Journeys COMPLETED, and only counts once', async () => {
  setDay(today);
  const run = await runFor(today, { seconds: 60 });
  const s = await req('start', {}, 'alice');
  assert.equal(s.headers.get('x-devvit-user-progress'), 'STARTED');
  clock += 61_000;
  const r = await req('storm', run, 'alice');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.score > 0);
  assert.equal(r.json.streak, 1);
  assert.equal(r.headers.get('x-devvit-user-progress'), 'COMPLETED');
  assert.equal((await req('storm', run, 'alice')).status, 409);
});

test('concurrent duplicate submissions count a storm exactly once', async () => {
  const d = today + 40;
  setDay(d);
  const run = await runFor(d);
  await req('start', {}, 'zed');
  clock += 61_000;
  const results = await Promise.all([req('storm', run, 'zed'), req('storm', run, 'zed'), req('storm', run, 'zed')]);
  assert.equal(results.filter((r) => r.status === 200).length, 1, JSON.stringify(results.map((r) => [r.status, r.json.message])));
  assert.equal(results.filter((r) => r.status === 409).length, 2);
  const init = await req('init', undefined, 'zed');
  assert.equal(init.json.storms, 1, 'storm counted once');
  const map = await req('map', undefined, 'zed');
  assert.equal(Math.max(...Object.values(map.json.heat)), 1, 'heat counted once');
});

test('sharing replies to the pinned comment as the user, falling back to the app', async () => {
  setDay(today);
  const pinnedId = state.comments[0].id;
  let r = await req('share', { note: 'Went round the barns first' }, 'alice');
  assert.equal(r.json.ok, true);
  let c = state.comments.at(-1);
  assert.equal(c.runAs, 'USER');
  assert.equal(c.parentId, pinnedId);
  assert.match(c.text, /Went round the barns first/);
  state.failUserComment = true;
  await req('share', {}, 'mallory');
  c = state.comments.at(-1);
  assert.equal(c.runAs, 'APP');
  assert.match(c.text, /u\/mallory/);
  state.failUserComment = false;
  assert.equal((await req('share', {}, 'nobody')).status, 400, 'must play before sharing');
});

test('houses take damage, survivors are tracked, and streaks carry to the next day', async () => {
  const d2 = today + 1;
  setDay(d2);
  const plots = await plotsFor(d2);
  const town = game.buildTown(d2, plots);
  const house = town.find((t) => t.owner?.o === 'alice');
  assert.ok(house, 'alice’s house is in tomorrow’s town');
  const hunter = await runFor(d2, { target: house.id });
  assert.ok(hunter.seq.includes(house.id), 'the hunting storm reaches alice’s house');
  let r = await play('dave', hunter);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.victims.includes('alice'));
  r = await play('erin', await runFor(d2, { seconds: 61, target: 'none' }));
  r = await req('init', undefined, 'alice');
  assert.equal(r.json.houseToday.storms, 2);
  assert.ok(r.json.houseToday.hits >= 1);
  assert.equal(r.json.houseToday.firstBy, 'dave');
  const mine = await play('alice', await runFor(d2));
  assert.equal(mine.json.streak, 2, 'played yesterday and today');
});

test('replaying an older day never breaks a streak', async () => {
  const d0 = today - 1;
  setDay(d0);
  const r = await play('alice', await runFor(d0));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.streak, 2);
});

test('storm map: the verified route adds to shared heat, and the player sees their own line', async () => {
  const d = today + 5;
  setDay(d);
  const run = await runFor(d);
  const r = await play('gina', run);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const m = await req('map', undefined, 'gina');
  assert.equal(m.json.storms, 1);
  assert.ok(m.json.mine.length > 20);
  const start = game.stormStart(d);
  assert.equal(m.json.heat[String(game.heatCell(start.x, start.z))], 1, 'the start cell, once');
  assert.notEqual(game.calmestCorner(m.json.heat), start.name, 'the busy corner is not the calmest');
});

test('leaderboards: live ranks with shared ties, and your rank outside the top 10', async () => {
  const d = today + 60;
  setDay(d);
  // 12 players with real storms of different lengths; two of them identical (a tie).
  const lengths = [60, 60, 58, 56, 54, 52, 50, 48, 46, 44, 42, 40];
  for (let n = 0; n < lengths.length; n++) {
    const run = await runFor(d, { seconds: lengths[n] });
    const pad = structuredClone(run);
    const lastT = pad.track[pad.track.length - 3];
    for (let t = lastT + 250; t <= 60_000; t += 250) pad.track.push(t, pad.track[pad.track.length - 2], pad.track[pad.track.length - 1]);
    const r = await play(`p${String(n).padStart(2, '0')}`, pad);
    assert.equal(r.status, 200, JSON.stringify(r.json));
  }
  const b = (await req('board', undefined, 'p11')).json;
  assert.equal(b.storms.players, 12);
  assert.equal(b.storms.top.length, 10);
  assert.equal(b.storms.top[0].rank, 1);
  assert.equal(b.storms.top[1].rank, 1, 'p00 and p01 played identical storms and share #1');
  assert.equal(b.storms.top[2].rank, 3, 'the next rank skips the tie');
  assert.ok(b.storms.me, 'p11 is outside the top 10 but still sees their rank');
  assert.ok(b.storms.me.rank > 10);
  assert.ok(!b.storms.top.some((r) => r.name === 'p11'));
});

test('logged out: a storm timed by visitor id is saved under the Reddit name after signing in', async () => {
  const d = today + 70;
  setDay(d);
  context.loid = 't2_visitor123';
  const run = await runFor(d);
  // Logged out: the storm is timed, but saving needs a Reddit account.
  state.user = undefined;
  await req('start', {});
  clock += 61_000;
  const anon = await req('storm', run);
  assert.equal(anon.status, 401);
  // Signs in on the same device: init offers to save, and the storm counts.
  const init = await req('init', undefined, 'newcomer');
  assert.equal(init.json.canSaveTrial, true);
  const saved = await req('storm', run, 'newcomer');
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal((await req('init', undefined, 'newcomer')).json.canSaveTrial, false);
  context.loid = undefined;
});

test('return visit: House Report for today’s town, and older posts link to today', async () => {
  setDay(today);
  const t = await req('init', undefined, 'alice');
  assert.equal(t.json.current, today);
  assert.equal(t.json.todayUrl, null, 'today’s post needs no link');
  assert.ok(t.json.nextTownAt > Date.now());
  setDay(today - 3);
  const o = await req('init', undefined, 'alice');
  assert.equal(o.json.day, today - 3);
  assert.match(o.json.todayUrl, /\/comments\//, 'an older post links to today’s town');
  // alice built for tomorrow earlier; on tomorrow's post the report is her house in that town.
  setDay(today + 1);
  const r = (await req('init', undefined, 'alice')).json;
  assert.ok(r.houseToday);
});

test('discussion: the pinned prompt asks where you built, and shares say which corner', async () => {
  const pinned = state.comments[0];
  assert.match(pinned.text, /Where did you build, and did that corner actually hold up\?/);
  await createDailyPost(today + 1);
  setDay(today + 1);
  await req('share', { note: 'Hid behind the barn' }, 'dave');
  const c = state.comments.at(-1);
  assert.match(c.text, /F\d|Dust devil/);
  assert.match(c.text, /Hid behind the barn/);
  setDay(today + 1);
  await req('share', {}, 'alice');
  assert.match(state.comments.at(-1).text, /Built in the (north|south)-(east|west)/);
});

test('the signed-in username from the request context is used even if the API lookup returns nothing', async () => {
  setDay(today);
  state.user = undefined;
  context.username = 'ctx_player';
  const r = await req('init');
  assert.equal(r.json.username, 'ctx_player');
  context.username = undefined;
  assert.equal((await req('init')).json.username, null, 'no context and no API user means logged out');
});

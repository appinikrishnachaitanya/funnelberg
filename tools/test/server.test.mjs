import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, createDailyPost, fake, game } from './bundle.mjs';

const { state, context } = fake;
const req = async (path, body, user) => {
  if (user !== undefined) state.user = user;
  const res = await api.request(`/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json(), headers: res.headers };
};
const today = game.dayNumber();

// A legal storm: swallow everything small enough, smallest first, as a real storm would.
const legalSeq = (town) => {
  const left = [...town].sort((a, b) => game.KINDS[a.k].size - game.KINDS[b.k].size);
  const seq = []; let score = 0;
  for (const t of left) { if (game.KINDS[t.k].size <= game.powerFor(score)) { seq.push(t.id); score += game.KINDS[t.k].pts; } }
  return seq;
};

test('daily post is created once, with a pinned storm-report comment', async () => {
  const a = await createDailyPost(today);
  const b = await createDailyPost(today);
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(b.id, a.id);
  assert.equal(state.posts.length, 1);
  assert.match(state.posts[0].title, /Funnelburg #\d+/);
  const pinned = state.comments[0];
  assert.equal(pinned.runAs, 'APP');
  assert.equal(pinned.distinguished, true);
  assert.equal(pinned.sticky, true);
  context.postId = a.id;
});

test('init works for a new player', async () => {
  const r = await req('init', undefined, 'alice');
  assert.equal(r.status, 200);
  assert.equal(r.json.day, today);
  assert.equal(r.json.played, null);
  assert.equal(r.json.storms, 0);
});

test('building: one house per player per day, no double-booking a plot', async () => {
  const plot = game.PLOTS[0].id;
  let r = await req('build', { plot, style: 'tall', color: 2 }, 'alice');
  assert.equal(r.json.ok, true);
  r = await req('build', { plot, style: 'cabin', color: 1 }, 'bob');
  assert.equal(r.json.ok, false, 'bob cannot take alice’s plot');
  r = await req('build', { plot: game.PLOTS[1].id, style: 'cabin', color: 1 }, 'alice');
  assert.equal(r.json.ok, false, 'alice cannot build twice');
  r = await req('build', { plot: 'nope', style: 'cabin', color: 1 }, 'alice');
  assert.equal(r.status, 400);
  r = await req('build', { plot: game.PLOTS[1].id, style: 'castle', color: 1 }, 'bob');
  assert.equal(r.status, 400, 'unknown style rejected');
  r = await req('tomorrow', undefined, 'alice');
  assert.equal(r.json.mine, plot);
  assert.equal(r.json.taken[plot].o, 'alice');
});

test('a forged storm is rejected', async () => {
  const town = game.buildTown(today, {});
  const hall = town.find((t) => t.k === 'hall');
  let r = await req('storm', { seq: [hall.id], ms: 60000 }, 'mallory');
  assert.equal(r.status, 400, 'cannot swallow town hall as a dust devil');
  r = await req('storm', { seq: legalSeq(town), ms: 3000 }, 'mallory');
  assert.equal(r.status, 400, 'storm that ended too early');
  r = await req('storm', { seq: ['x1', 'x1'], ms: 60000 }, 'mallory');
  assert.equal(r.status, 400, 'unknown ids');
});

test('a legal storm scores, ranks, sends Journeys COMPLETED, and only counts once', async () => {
  const town = game.buildTown(today, {});
  const seq = legalSeq(town).slice(0, 40);
  const s = await req('start', {}, 'alice');
  assert.equal(s.headers.get('x-devvit-user-progress'), 'STARTED');
  const r = await req('storm', { seq, ms: 60000 }, 'alice');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.score > 0);
  assert.equal(r.json.rank, 1);
  assert.equal(r.json.streak, 1);
  assert.equal(r.headers.get('x-devvit-user-progress'), 'COMPLETED');
  const again = await req('storm', { seq, ms: 60000 }, 'alice');
  assert.equal(again.status, 409);
  const small = await req('storm', { seq: seq.slice(0, 5), ms: 60000 }, 'bob');
  assert.equal(small.json.rank, 2);
  const init = await req('init', undefined, 'bob');
  assert.equal(init.json.storms, 2);
  assert.deepEqual(init.json.leaderboard.map((x) => x.name), ['alice', 'bob']);
});

test('sharing replies to the pinned comment as the user, falling back to the app', async () => {
  const pinnedId = state.comments[0].id;
  let r = await req('share', { note: 'Went round the barns first' }, 'alice');
  assert.equal(r.json.ok, true);
  let c = state.comments.at(-1);
  assert.equal(c.id !== pinnedId, true);
  assert.equal(c.runAs, 'USER');
  assert.equal(c.id.startsWith('t1_'), true);
  assert.match(c.text, /Went round the barns first/);
  assert.equal(c.parentId, pinnedId, 'reply goes under the pinned comment');
  state.failUserComment = true;
  r = await req('share', {}, 'bob');
  c = state.comments.at(-1);
  assert.equal(c.runAs, 'APP');
  assert.match(c.text, /u\/bob/);
  state.failUserComment = false;
  r = await req('share', {}, 'carol');
  assert.equal(r.status, 400, 'must play before sharing');
});

test('houses take damage, survivors are tracked, and streaks carry to the next day', async () => {
  // Tomorrow: alice's house exists. Simulate the next day by moving the post to tomorrow's town.
  const d2 = today + 1;
  const plots = { [game.PLOTS[0].id]: { o: 'alice', s: 'tall', c: 2 } };
  const town = game.buildTown(d2, plots);
  const house = town.find((t) => t.owner?.o === 'alice');
  assert.ok(house, 'alice’s house is in tomorrow’s town');
  context.postData = { day: d2 };
  // dave's storm grows big enough to reach houses, swallowing alice's house.
  const seq = legalSeq(town);
  assert.ok(seq.includes(house.id), 'a full legal storm reaches alice’s house');
  let r = await req('storm', { seq, ms: 60000 }, 'dave');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.victims, ['alice']);
  r = await req('storm', { seq: seq.slice(0, 3), ms: 60000 }, 'erin');
  r = await req('init', undefined, 'alice');
  assert.equal(r.json.houseToday.storms, 2);
  assert.equal(r.json.houseToday.hits, 1);
  assert.equal(r.json.houseToday.firstBy, 'dave');
  assert.equal(r.json.survivors[0].name, 'alice');
  const mine = await req('storm', { seq: seq.slice(0, 10), ms: 60000 }, 'alice');
  assert.equal(mine.json.streak, 2, 'played yesterday and today');
  context.postData = undefined;
});

test('replaying an older day never breaks a streak', async () => {
  const town = game.buildTown(today - 1, {});
  context.postData = { day: today - 1 };
  const r = await req('storm', { seq: legalSeq(town).slice(0, 5), ms: 60000 }, 'alice');
  assert.equal(r.status, 200);
  assert.equal(r.json.streak, 2, 'streak from today and tomorrow is kept');
  context.postData = undefined;
});

test('storm map: routes add up into shared heat, each storm counts a cell once', async () => {
  context.postData = { day: today + 5 };
  const town = game.buildTown(today + 5, {});
  const seq = legalSeq(town).slice(0, 4);
  const path = [-39, -39, -30, -39, -30, -39, -20, -39];
  let r = await req('storm', { seq, ms: 60000, path }, 'gina');
  assert.equal(r.status, 200);
  r = await req('storm', { seq, ms: 60000, path: [-39, -39, -36, -39, 9999, 'x'] }, 'hank');
  assert.equal(r.status, 200, 'junk in a path is cleaned up, not fatal');
  const m = await req('map', undefined, 'gina');
  assert.equal(m.json.storms, 2);
  assert.deepEqual(m.json.mine, path);
  const start = String(game.heatCell(-39, -39));
  assert.equal(m.json.heat[start], 2, 'both storms passed the start cell, once each');
  const mid = String(game.heatCell(-25, -39));
  assert.equal(m.json.heat[mid], 1, 'gap between samples is filled in');
  assert.equal(game.calmestCorner(m.json.heat) !== 'north-west', true, 'the busy corner is not the calmest');
  context.postData = undefined;
});

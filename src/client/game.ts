import '@fontsource/lilita-one/latin-400.css';
import { showToast } from '@devvit/web/client';
import type { InitResponse, StormResult } from '../shared/api';
import {
  HOUSE_STYLES,
  KINDS,
  PLOTS,
  PLOT_BY_ID,
  TIERS,
  WALL_COLORS,
  buildTown,
  calmestCorner,
  scoreStorm,
  stormStart,
  type HouseStyle,
  type Thing,
} from '../shared/game';
import { endSound, isMuted, moo, setMuted, setWind, swallowSound, tierUpSound, unlockAudio } from './audio';
import { ApiError, api } from './net';
import { createWorld } from './world';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el as T;
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const show = (id: string | null) => {
  for (const p of ['loading', 'intro', 'end', 'board']) $(p).hidden = p !== id;
};
const say = (msg: string) => {
  try {
    showToast(msg);
  } catch {
    console.log(msg);
  }
};

const world = createWorld($('stage'));
let init: InitResponse | null = null;
let town: Thing[] = [];

// ---------- sound toggle ----------
const muteBtn = $<HTMLButtonElement>('mute');
const syncMute = () => (muteBtn.textContent = isMuted() ? '🔇' : '🔊');
syncMute();
muteBtn.addEventListener('click', () => {
  unlockAudio();
  setMuted(!isMuted());
  syncMute();
});

// ---------- intro ----------
const houseLine = (i: InitResponse) => {
  const h = i.houseToday;
  if (!h) return `<div class="card house-card"><span class="ico">🏡</span><div>No house in this town yet. Storm it, then <strong>build yours for tomorrow</strong>.</div></div>`;
  const alive = h.storms - h.hits;
  const verdict = h.storms === 0 ? 'No storms yet. It’s standing proud.' : h.hits === 0 ? `Untouched by all ${h.storms} storms! 🏆` : `Survived <strong>${alive} of ${h.storms}</strong> storms.`;
  const by = h.firstBy ? `<div class="muted">First flattened by u/${esc(h.firstBy)}</div>` : '';
  return `<div class="card house-card"><span class="ico">🏠</span><div>Your house: ${verdict}${by}</div></div>`;
};

const renderIntro = () => {
  const i = init;
  if (!i) return;
  const played = i.played;
  const tomorrowBtn = i.houseTomorrow
    ? `<button class="secondary" type="button" data-act="build">✓ Tomorrow’s house built</button>`
    : `<button class="secondary" type="button" data-act="build">🏗️ Build tomorrow’s house</button>`;
  $('intro').innerHTML = `
    <h1>Funnelburg #${i.day}</h1>
    <p class="muted">${i.builders ? `Built by <b>${i.builders}</b> ${i.builders === 1 ? 'redditor' : 'redditors'}` : 'A brand-new town'} · <b>${i.storms}</b> ${i.storms === 1 ? 'storm' : 'storms'} so far</p>
    <div class="stat-row">${i.streak > 0 ? `<span class="pill hot">🔥 ${i.streak}-day streak</span>` : ''}<span class="pill">Storm forms in the ${stormStart(i.day).name}</span></div>
    ${houseLine(i)}
    ${played ? `<div class="card">Today’s storm: <strong>${esc(played.tier)}</strong> · flattened <strong>${played.pct}%</strong> · #${played.rank} of ${played.players}</div>` : ''}
    <div class="stack">
      ${played
        ? `<button class="primary" type="button" data-act="practice">🌪️ Practice storm</button>`
        : i.username
          ? `<button class="primary" type="button" data-act="ranked">🌪️ Unleash the storm</button><p class="muted" style="text-align:center;margin:0">One ranked storm a day · 60 seconds · drag to steer</p>`
          : `<button class="primary" type="button" data-act="practice">🌪️ Practice storm</button><p class="muted" style="text-align:center;margin:0">Log in to Reddit for ranked storms and a house.</p>`}
      <div class="two">${tomorrowBtn}<button class="secondary" type="button" data-act="board">🏆 Leaderboard</button></div>
      <button class="secondary" type="button" data-act="map">🗺️ Storm map: where everyone’s storm went</button>
    </div>`;
  show('intro');
};

// ---------- leaderboard ----------
const renderBoard = () => {
  const i = init;
  if (!i) return;
  const me = i.username;
  const storms = i.leaderboard.length
    ? i.leaderboard.map((r, n) => `<li class="${r.name === me ? 'me' : ''}"><span>${n + 1}</span><span>u/${esc(r.name)}</span><span class="r">${esc(r.tier)} · ${r.pct}%</span></li>`).join('')
    : '<li><span></span><span class="muted">No storms yet. Be the first!</span><span></span></li>';
  const houses = i.survivors.length
    ? i.survivors.map((r, n) => `<li class="${r.name === me ? 'me' : ''}"><span>${n + 1}</span><span>u/${esc(r.name)}</span><span class="r">${r.storms - r.hits}/${r.storms} survived</span></li>`).join('')
    : '<li><span></span><span class="muted">No player houses in this town yet.</span><span></span></li>';
  $('board').innerHTML = `
    <h2>Funnelburg #${i.day}</h2>
    <div class="card"><h3>🌪️ Biggest storms</h3><ul class="list">${storms}</ul></div>
    <div class="card"><h3>🏠 Last houses standing</h3><ul class="list">${houses}</ul></div>
    <div class="stack"><button class="secondary" type="button" data-act="map">🗺️ Storm map</button><button class="secondary" type="button" data-act="back">Back</button></div>`;
  show('board');
};

// ---------- storm ----------
const hud = { pct: $('pct'), bar: $('bar'), tier: $('tier'), time: $('time'), banner: $('banner'), toasts: $('toasts'), flash: $('flash') };
let lastBanner = '';
const banner = (text: string, alert = false) => {
  const key = text + alert;
  if (key === lastBanner) return;
  lastBanner = key;
  hud.banner.textContent = text;
  hud.banner.classList.toggle('alert', alert);
  hud.banner.hidden = !text;
};
const toast = (text: string) => {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = text;
  hud.toasts.append(t);
  setTimeout(() => t.remove(), 2700);
  while (hud.toasts.children.length > 4) hud.toasts.firstChild?.remove();
};
const tierUp = (name: string) => {
  const idx = TIERS.findIndex((t) => t.name === name);
  const t = TIERS[idx];
  if (!t) return;
  const d = document.createElement('div');
  d.className = 'tierup';
  d.innerHTML = `${esc(t.name)}!<small>${esc(t.unlocks)} unlocked</small>`;
  $('stage').append(d);
  setTimeout(() => d.remove(), 1400);
  hud.flash.classList.remove('on');
  void hud.flash.offsetWidth;
  hud.flash.classList.add('on');
  tierUpSound();
};

let lastSec = -1;
/**
 * Every screen change bumps this. Async panel loads compare it before touching the 3D scene,
 * so a late response from a panel the player already closed can't hijack a running storm.
 */
let view = 0;
const nextView = () => ++view;

const runStorm = async (ranked: boolean) => {
  nextView();
  const i = init;
  if (!i) return;
  unlockAudio();
  show(null);
  $('hud').hidden = false;
  lastBanner = '';
  banner('Drag anywhere to steer the storm');
  const coach = $('coach');
  coach.hidden = false;
  const hideCoach = () => (coach.hidden = true);
  $('stage').addEventListener('pointerdown', hideCoach, { once: true });
  addEventListener('keydown', hideCoach, { once: true });
  setTimeout(hideCoach, 5000);
  town = buildTown(i.day, i.plots);
  world.showTown(town);
  if (ranked) api.start().catch(() => undefined);
  hud.tier.textContent = 'Dust devil';
  world.storm({
    start: stormStart(i.day),
    onSwallow: (t, newTier) => {
      swallowSound(KINDS[t.k].size);
      if (t.k === 'cow' && Math.random() < 0.3) moo();
      if (t.owner) toast(t.owner.o === i.username ? '😱 You flattened your own house!' : `🏚️ Flattened u/${t.owner.o}’s house!`);
      if (newTier) tierUp(newTier);
    },
    onTick: (s) => {
      hud.pct.textContent = `${s.pct}%`;
      hud.bar.style.width = `${s.pct}%`;
      hud.tier.textContent = s.tier;
      const sec = Math.ceil(s.timeLeft);
      if (sec !== lastSec) {
        lastSec = sec;
        hud.time.textContent = String(sec);
        hud.time.style.color = sec <= 10 ? '#ff4f5e' : '';
      }
      setWind(s.power);
      const idx = TIERS.findIndex((t) => t.name === s.tier);
      const next = TIERS[idx + 1];
      const need = s.blocked ? TIERS.find((t) => t.min >= KINDS[s.blocked!].size - 1e-9) : undefined;
      if (s.blocked && need) banner(`Too big! Grow to ${need.name} to swallow ${KINDS[s.blocked].label}`, true);
      else if (s.timeLeft > 55) banner('Drag anywhere to steer the storm');
      else if (next) banner(`Next: ${next.name} unlocks ${next.unlocks}`);
      else banner('Town hall is yours. Flatten everything!');
    },
    onEnd: (seq, _ms, track, times) => void finishStorm(ranked, seq, track, times),
  });
};

const finishStorm = async (ranked: boolean, seq: string[], track: number[], times: number[]) => {
  setWind(0);
  endSound();
  $('hud').hidden = true;
  hud.banner.hidden = true;
  $('coach').hidden = true;
  world.idle();
  const local = scoreStorm(town, seq);
  let result: StormResult | null = null;
  let error = '';
  if (ranked) {
    try {
      result = await api.storm({ seq, times, track });
      if (init) init.played = result;
    } catch (e) {
      error = e instanceof ApiError ? e.message : 'Could not save your storm.';
    }
  }
  renderEnd(ranked, result, local ? { pct: local.pct, tier: local.tier, victims: town.filter((t) => t.owner && local.swallowed.has(t.id)).map((t) => t.owner!.o) } : null, error);
};

const renderEnd = (ranked: boolean, r: StormResult | null, local: { pct: number; tier: string; victims: string[] } | null, error: string) => {
  const i = init;
  if (!i) return;
  const tier = r?.tier ?? local?.tier ?? 'Dust devil';
  const pct = r?.pct ?? local?.pct ?? 0;
  const victims = (r?.victims ?? local?.victims ?? []).filter((v) => v !== i.username);
  const victimsHtml = victims.length
    ? `<div class="card">🏚️ You flattened ${victims.length} ${victims.length === 1 ? 'redditor’s house' : 'redditors’ houses'}: ${victims.slice(0, 6).map((v) => `u/${esc(v)}`).join(', ')}${victims.length > 6 ? '…' : ''}</div>`
    : '';
  const canShare = ranked && r;
  $('end').innerHTML = `
    <div class="result-head">
      <div><div class="muted">${ranked ? 'Ranked storm' : 'Practice storm'}</div><div class="big-tier">${esc(tier)}</div></div>
      <div class="num"><b>${pct}%</b><span class="muted">flattened</span>${r ? `<b>#${r.rank}</b><span class="muted">of ${r.players} today</span>` : ''}</div>
    </div>
    ${r && r.streak > 1 ? `<div class="stat-row"><span class="pill hot">🔥 ${r.streak}-day streak</span></div>` : ''}
    ${victimsHtml}
    ${error ? `<div class="card">⚠️ ${esc(error)}</div>` : ''}
    ${canShare ? `<div class="card"><h3>Post to storm reports</h3><textarea id="note" maxlength="140" placeholder="Your strategy, or a word for the houses you flattened (optional)"></textarea><div class="stack" style="margin-top:8px"><button class="primary" type="button" data-act="share">💬 Post my storm report</button></div></div>` : ''}
    <div class="stack">
      <div class="two"><button class="secondary" type="button" data-act="build">${i.houseTomorrow ? '✓ House built' : '🏗️ Build tomorrow’s house'}</button><button class="secondary" type="button" data-act="practice">🌪️ Practice again</button></div>
      <div class="two"><button class="secondary" type="button" data-act="map">🗺️ Storm map</button><button class="secondary" type="button" data-act="home">Back to town</button></div>
    </div>`;
  show('end');
};

// ---------- build ----------
let style: HouseStyle = 'cottage';
let color = 0;
let pickedPlot: string | null = null;
const styleLabels: Record<HouseStyle, string> = { cottage: 'Cottage', tall: 'Tall house', cabin: 'Cabin' };

const renderPickers = () => {
  $('styles').innerHTML = HOUSE_STYLES.map((s) => `<button class="opt" type="button" data-style="${s}" aria-pressed="${s === style}">${styleLabels[s]}</button>`).join('');
  $('colors').innerHTML = WALL_COLORS.map((c, n) => `<button class="swatch" type="button" data-color="${n}" aria-label="Colour ${n + 1}" aria-pressed="${n === color}" style="background:${c}"></button>`).join('');
};
const updatePreview = () => world.preview(pickedPlot ? PLOT_BY_ID.get(pickedPlot) ?? null : null, style, color, init?.username ?? 'you');

const openBuild = async () => {
  const i = init;
  if (!i) return;
  const ticket = nextView();
  if (!i.username) return say('Log in to Reddit to build a house.');
  show(null);
  $('build').hidden = false;
  $('build-hint').textContent = 'Loading tomorrow’s town…';
  pickedPlot = null;
  $<HTMLButtonElement>('build-go').disabled = true;
  renderPickers();
  try {
    const t = await api.tomorrow();
    if (ticket !== view) return;
    const corner = stormStart(t.day).name;
    const things = buildTown(t.day, t.taken);
    if (t.mine) {
      world.build(things, [], stormStart(t.day), () => undefined);
      $('build-hint').textContent = `Your house is ready for Funnelburg #${t.day}. Tomorrow’s storm forms in the ${corner}. Good luck!`;
      $('styles').innerHTML = '';
      $('colors').innerHTML = '';
      $('build-go').hidden = true;
      return;
    }
    $('build-go').hidden = false;
    const free = PLOTS.filter((p) => !t.taken[p.id]);
    world.build(things, free, stormStart(t.day), (id) => {
      pickedPlot = id;
      $<HTMLButtonElement>('build-go').disabled = !id;
      updatePreview();
    });
    $('build-hint').textContent = `Tap a glowing plot. Tomorrow’s storm forms in the ${corner} (red ring). ${free.length} plots left.`;
  } catch {
    $('build-hint').textContent = 'Could not load tomorrow’s town. Try again in a moment.';
  }
};

// ---------- storm map ----------
const openMap = async () => {
  const i = init;
  if (!i) return;
  const ticket = nextView();
  show(null);
  $('map').hidden = false;
  $('map-title').textContent = `Storm map · #${i.day}`;
  $('map-text').textContent = 'Loading everyone’s storms…';
  try {
    const m = await api.map();
    if (ticket !== view) return;
    world.map(buildTown(m.day, i.plots), m.heat, m.mine);
    const n = m.storms;
    const lines = [
      n ? `Every storm today, laid on top of each other: <b>${n}</b> ${n === 1 ? 'storm' : 'storms'} so far.` : 'No storms yet today. Be the first to leave a mark!',
      m.mine.length ? 'The white line is your storm.' : '',
      n ? `Calmest part of town: the <b>${calmestCorner(m.heat)}</b>. Tomorrow’s storm forms in the <b>${stormStart(m.day + 1).name}</b>.` : '',
    ].filter(Boolean);
    $('map-text').innerHTML = lines.join(' ');
  } catch {
    $('map-text').textContent = 'Could not load the storm map. Try again in a moment.';
  }
};
$('map-close').addEventListener('click', () => {
  nextView();
  $('map').hidden = true;
  if (init) world.showTown(buildTown(init.day, init.plots));
  world.demo();
  renderIntro();
});

const closeBuild = () => {
  nextView();
  $('build').hidden = true;
  world.preview(null, style, color, '');
  if (init) world.showTown(buildTown(init.day, init.plots));
  world.demo();
  renderIntro();
};

$('build').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  if (b.dataset.style) {
    style = b.dataset.style as HouseStyle;
    renderPickers();
    updatePreview();
  } else if (b.dataset.color) {
    color = Number(b.dataset.color);
    renderPickers();
    updatePreview();
  }
});
$('build-close').addEventListener('click', closeBuild);
$('build-go').addEventListener('click', async () => {
  if (!pickedPlot) return;
  const btn = $<HTMLButtonElement>('build-go');
  btn.disabled = true;
  try {
    const r = await api.build({ plot: pickedPlot, style, color });
    say(r.message);
    if (r.ok && init) {
      init.houseTomorrow = pickedPlot;
      $('build-hint').textContent = `🏠 Built! Come back tomorrow to see if it survives the storm.`;
      $('styles').innerHTML = '';
      $('colors').innerHTML = '';
      btn.hidden = true;
    } else {
      btn.disabled = false;
      void openBuild();
    }
  } catch (e) {
    say(e instanceof ApiError ? e.message : 'Could not build. Try again.');
    btn.disabled = false;
  }
});

// ---------- panel actions ----------
document.addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
  if (!b) return;
  unlockAudio();
  const act = b.dataset.act;
  if (act !== 'build' && act !== 'map' && act !== 'share') nextView();
  if (act === 'ranked') void runStorm(true);
  else if (act === 'practice') void runStorm(false);
  else if (act === 'build') void openBuild();
  else if (act === 'board') renderBoard();
  else if (act === 'map') void openMap();
  else if (act === 'back' || act === 'home') {
    if (init) world.showTown(buildTown(init.day, init.plots));
    world.demo();
    renderIntro();
  } else if (act === 'share') {
    b.disabled = true;
    const note = document.querySelector<HTMLTextAreaElement>('#note')?.value ?? '';
    try {
      const r = await api.share(note);
      say(r.message);
      b.textContent = '✓ Posted';
    } catch (err) {
      say(err instanceof ApiError ? err.message : 'Could not post. Try again.');
      b.disabled = false;
    }
  }
});

// ---------- boot ----------
const boot = async () => {
  try {
    init = await api.init();
    world.setUser(init.username);
    town = buildTown(init.day, init.plots);
    world.showTown(town);
    world.demo();
    renderIntro();
  } catch (e) {
    $('loading').innerHTML = `<h1>Funnelburg</h1><p class="muted">${esc(e instanceof Error ? e.message : 'Could not load the town.')}</p><div class="stack"><button class="primary" type="button" id="retry">Try again</button></div>`;
    $('retry').addEventListener('click', () => void boot());
  }
};
world.showTown(buildTown(1, {}));
world.demo();
void boot();

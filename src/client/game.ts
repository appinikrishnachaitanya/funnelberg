import '@fontsource/lilita-one/latin-400.css';
import { navigateTo, showLoginPrompt, showToast } from '@devvit/web/client';
import type { BoardResponse, InitResponse, StormRequest, StormResult } from '../shared/api';
import {
  HOUSE_STYLES,
  KINDS,
  PLOTS,
  PLOT_BY_ID,
  TIERS,
  WALL_COLORS,
  buildTown,
  calmestCorner,
  quarterOf,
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

// Small persistent bits. Storage can be blocked in some webviews, so every access is guarded.
const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string | null) => {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {
      /* storage blocked */
    }
  },
};
/** A storm played while logged out, kept so it can be saved right after signing in. */
type Pending = { day: number; at: number; run: StormRequest };
const loadPending = (day: number): Pending | null => {
  try {
    const p = JSON.parse(store.get('fb-pending') ?? 'null') as Pending | null;
    return p && p.day === day && Date.now() - p.at < 14 * 60_000 ? p : null;
  } catch {
    return null;
  }
};
const fmtLeft = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};
const ago = (days: number) => (days === 1 ? 'yesterday' : `${days} days ago`);

/**
 * Every screen change bumps this. Async panel loads compare it before touching the 3D scene,
 * so a late response from a panel the player already closed can't hijack a running storm.
 */
let view = 0;
const nextView = () => ++view;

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

// ---------- welcome: House Report first, then one clear action ----------
const houseReport = (i: InitResponse) => {
  const h = i.houseReport;
  if (!i.username) return `<div class="card report"><span class="ico">🏡</span><div><b>Build a house in tomorrow’s town.</b><div class="muted">Try a storm now. Sign in with Reddit to save it and build.</div></div></div>`;
  if (!h) {
    return i.houseTomorrow
      ? `<div class="card report"><span class="ico">🏗️</span><div><b>Your house is ready for tomorrow.</b><div class="muted">Next town in ${fmtLeft(i.nextTownAt - Date.now())}.</div></div></div>`
      : `<div class="card report"><span class="ico">🏡</span><div><b>You don’t have a house in today’s town.</b><div class="muted">Storm it, then build one for tomorrow.</div></div></div>`;
  }
  const verdict = h.storms === 0 ? 'is standing. No storms yet.' : h.hits === 0 ? `survived all <strong>${h.storms}</strong> storms! 🏆` : `survived <strong>${h.storms - h.hits} of ${h.storms}</strong> storms.`;
  const by = h.firstBy ? ` First flattened by <b>u/${esc(h.firstBy)}</b>.` : '';
  return `<div class="card report hero"><span class="ico">${h.hits ? '🏚️' : '🏠'}</span><div><b>Your house ${verdict}</b><div class="muted">${by}</div></div></div>`;
};

const renderIntro = () => {
  const i = init;
  if (!i) return;
  const old = i.day !== i.current;
  const played = i.played;
  let primary: string;
  if (old) primary = i.todayUrl ? `<button class="primary" type="button" data-act="today">🌪️ Play today’s town</button>` : `<button class="primary" type="button" data-act="practice">🌪️ Practice in this town</button>`;
  else if (!played) primary = `<button class="primary" type="button" data-act="ranked">🌪️ ${i.username ? 'Play today’s storm' : 'Try today’s storm'}</button>`;
  else if (i.username && !i.houseTomorrow) primary = `<button class="primary" type="button" data-act="build">🏗️ Build tomorrow’s house</button>`;
  else primary = `<button class="primary" type="button" data-act="practice">🌪️ Practice storm</button>`;
  $('intro').innerHTML = `
    ${old ? `<div class="pill old">This is Funnelburg #${i.day}, from ${ago(i.current - i.day)}</div>` : ''}
    <h1>Funnelburg #${i.day}</h1>
    <p class="muted">${i.builders ? `Built by <b>${i.builders}</b> ${i.builders === 1 ? 'redditor' : 'redditors'}` : 'A brand-new town'} · <b>${i.storms}</b> ${i.storms === 1 ? 'storm' : 'storms'} so far${i.streak > 0 ? ` · 🔥 ${i.streak}-day streak` : ''}</p>
    ${houseReport(i)}
    ${played && !old ? `<div class="card">Today’s storm: <strong>${esc(played.tier)}</strong> · flattened <strong>${played.pct}%</strong>${i.board.storms.me ? ` · #${i.board.storms.me.rank} of ${i.board.storms.players}` : ''}</div>` : ''}
    <div class="stack">
      ${primary}
      ${!played && !old ? `<p class="muted center">60 seconds · drag to steer · one ranked storm a day</p>` : ''}
      <div class="two"><button class="secondary" type="button" data-act="board">🏆 Leaderboards</button><button class="secondary" type="button" data-act="map">🗺️ Storm map</button></div>
    </div>`;
  show('intro');
};

// ---------- leaderboards: the town's comparison, with your own rank ----------
const row = (rank: number, name: string, right: string, me: boolean) =>
  `<li class="${me ? 'me' : ''}"><span>${rank}</span><span>u/${esc(name)}${me ? ' (you)' : ''}</span><span class="r">${right}</span></li>`;
const renderBoard = (b: BoardResponse) => {
  const i = init;
  if (!i) return;
  const me = i.username;
  const st = b.storms, hs = b.houses;
  const stormRows = st.top.length ? st.top.map((r) => row(r.rank, r.name, `${esc(r.tier)} · ${r.pct}%`, r.name === me)).join('') : '<li><span></span><span class="muted">No storms yet. Be the first!</span><span></span></li>';
  const stormMe = st.me && !st.top.some((r) => r.name === me) ? `<li class="gap"><span></span><span>…</span><span></span></li>${row(st.me.rank, st.me.name, `${esc(st.me.tier)} · ${st.me.pct}%`, true)}` : '';
  const houseRows = hs.top.length ? hs.top.map((r) => row(r.rank, r.name, `${r.storms - r.hits}/${r.storms} survived`, r.name === me)).join('') : '<li><span></span><span class="muted">No player houses in this town yet.</span><span></span></li>';
  const houseMe = hs.me && !hs.top.some((r) => r.name === me) ? `<li class="gap"><span></span><span>…</span><span></span></li>${row(hs.me.rank, hs.me.name, `${hs.me.storms - hs.me.hits}/${hs.me.storms} survived`, true)}` : '';
  const yourRank = st.me ? `You’re <b>#${st.me.rank}</b> of ${st.players} storms` : me ? 'Play today’s storm to get a rank' : 'Sign in to get a rank';
  $('board').innerHTML = `
    <h2>Funnelburg #${b.day}</h2>
    <p class="muted">${yourRank}${hs.me ? ` · your house is <b>#${hs.me.rank}</b> of ${hs.houses}` : ''}</p>
    <div class="card"><h3>🌪️ Biggest storms</h3><ul class="list">${stormRows}${stormMe}</ul></div>
    <div class="card"><h3>🏠 Last houses standing</h3><ul class="list">${houseRows}${houseMe}</ul></div>
    <div class="stack"><button class="secondary" type="button" data-act="back">Back</button></div>`;
  show('board');
};
const openBoard = async () => {
  const i = init;
  if (!i) return;
  const ticket = nextView();
  renderBoard(i.board);
  try {
    const b = await api.board();
    i.board = b;
    if (ticket === view) renderBoard(b);
  } catch {
    /* keep the last known board */
  }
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

type Local = { pct: number; tier: string; victims: string[] };
const localResult = (seq: string[]): Local | null => {
  const l = scoreStorm(town, seq);
  return l ? { pct: l.pct, tier: l.tier, victims: town.filter((t) => t.owner && l.swallowed.has(t.id)).map((t) => t.owner!.o) } : null;
};

/** Saves a ranked storm and refreshes the town's leaderboards. */
const saveStorm = async (run: StormRequest) => {
  const r = await api.storm(run);
  if (init) {
    init.played = r;
    api.board().then((b) => init && (init.board = b)).catch(() => undefined);
  }
  return r;
};

const finishStorm = async (ranked: boolean, seq: string[], track: number[], times: number[]) => {
  setWind(0);
  endSound();
  $('hud').hidden = true;
  hud.banner.hidden = true;
  $('coach').hidden = true;
  world.idle();
  const local = localResult(seq);
  const run: StormRequest = { seq, times, track };
  if (!ranked) return renderEnd('practice', null, local, '');
  if (!init?.username) {
    // Logged out: keep the storm so it can be saved right after signing in with Reddit.
    store.set('fb-pending', JSON.stringify({ day: init?.day ?? 0, at: Date.now(), run } satisfies Pending));
    return renderEnd('trial', null, local, '');
  }
  try {
    renderEnd('ranked', await saveStorm(run), local, '');
  } catch (e) {
    renderEnd('ranked', null, local, e instanceof ApiError ? e.message : 'Could not save your storm.');
  }
};

/** The Storm Report: one card with the result, and building tomorrow's house as the next step. */
const renderEnd = (kind: 'ranked' | 'trial' | 'practice', r: StormResult | null, local: Local | null, error: string) => {
  const i = init;
  if (!i) return;
  const tier = r?.tier ?? local?.tier ?? 'Dust devil';
  const pct = r?.pct ?? local?.pct ?? 0;
  const victims = (r?.victims ?? local?.victims ?? []).filter((v) => v !== i.username);
  const label = kind === 'ranked' ? 'Storm Report' : kind === 'trial' ? 'Your first storm' : 'Practice storm';
  let primary: string, note = '';
  if (kind === 'trial') {
    primary = `<button class="primary" type="button" data-act="login">🔐 Sign in with Reddit to save it</button>`;
    note = `<p class="muted center">Saving uses your Reddit username, puts you on today’s board and lets you build a house.</p>`;
  } else if (!i.username) primary = `<button class="primary" type="button" data-act="login">🔐 Sign in to play ranked and build</button>`;
  else if (!i.houseTomorrow) primary = `<button class="primary" type="button" data-act="build">🏗️ Build tomorrow’s house</button>`;
  else primary = `<button class="primary" type="button" data-act="build">🏠 See your house</button>`;
  const canShare = kind === 'ranked' && r;
  $('end').innerHTML = `
    <div class="muted">${label}</div>
    <div class="scorecard">
      <div><div class="big-tier">${esc(tier)}</div><span class="muted">storm</span></div>
      <div><b>${pct}%</b><span class="muted">flattened</span></div>
      <div>${r ? `<b>#${r.rank}</b><span class="muted">of ${r.players} today</span>` : `<b>–</b><span class="muted">${kind === 'trial' ? 'sign in to rank' : 'not ranked'}</span>`}</div>
    </div>
    ${r && r.streak > 1 ? `<div class="stat-row"><span class="pill hot">🔥 ${r.streak}-day streak</span></div>` : ''}
    ${victims.length ? `<p class="muted">🏚️ Flattened ${victims.length} ${victims.length === 1 ? 'house' : 'houses'}: ${victims.slice(0, 4).map((v) => `u/${esc(v)}`).join(', ')}${victims.length > 4 ? '…' : ''}</p>` : ''}
    ${error ? `<div class="card">⚠️ ${esc(error)}</div>` : ''}
    <div class="stack">
      ${primary}
      ${note}
      <div class="two">${canShare ? `<button class="secondary" type="button" data-act="share-open">💬 Share</button>` : `<button class="secondary" type="button" data-act="board">🏆 Leaderboards</button>`}<button class="secondary" type="button" data-act="practice">🌪️ Practice</button></div>
      <div class="two"><button class="secondary" type="button" data-act="map">🗺️ Storm map</button><button class="secondary" type="button" data-act="home">Back to town</button></div>
    </div>
    <div class="card share" id="sharebox" hidden>
      <h3>Share to Storm Reports</h3>
      <p class="muted">Posts a short result as your reply under today’s pinned comment.</p>
      <textarea id="note" maxlength="200" placeholder="Where did you build, and did that corner actually hold up?"></textarea>
      <div class="stack" style="margin-top:8px"><button class="primary" type="button" data-act="share">💬 Post my report</button></div>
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
  if (!i.username) {
    showLoginPrompt();
    return;
  }
  show(null);
  $('build').hidden = false;
  $('build-hint').textContent = 'Loading tomorrow’s town…';
  pickedPlot = null;
  const go = $<HTMLButtonElement>('build-go');
  go.disabled = true;
  go.textContent = 'Build here';
  delete go.dataset.done;
  renderPickers();
  try {
    const t = await api.tomorrow();
    if (ticket !== view) return;
    const corner = stormStart(t.day).name;
    const things = buildTown(t.day, t.taken);
    if (t.mine) {
      world.build(things, [], stormStart(t.day), () => undefined);
      const mine = PLOT_BY_ID.get(t.mine);
      builtView(mine ? `in the ${quarterOf(mine.x, mine.z)}` : '', corner);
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

/** After placing: show the house and a live countdown to the next town. */
let countdown = 0;
const builtView = (where: string, corner: string, fresh = false) => {
  const i = init;
  if (!i) return;
  $('styles').innerHTML = '';
  $('colors').innerHTML = '';
  const go = $<HTMLButtonElement>('build-go');
  go.hidden = false;
  go.disabled = false;
  go.textContent = 'Done';
  go.dataset.done = '1';
  const tick = () => {
    $('build-hint').innerHTML = `${fresh ? '🏠 <b>Built!</b>' : '🏠 <b>Your house is ready.</b>'} It stands ${esc(where)} of tomorrow’s town, and the storm forms in the ${esc(corner)}. <b>Next town in ${fmtLeft(i.nextTownAt - Date.now())}.</b>`;
  };
  tick();
  clearInterval(countdown);
  countdown = window.setInterval(() => ($('build').hidden ? clearInterval(countdown) : tick()), 20_000);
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
  if ($('build-go').dataset.done) return closeBuild();
  if (!pickedPlot) return;
  const btn = $<HTMLButtonElement>('build-go');
  btn.disabled = true;
  try {
    const r = await api.build({ plot: pickedPlot, style, color });
    say(r.message);
    if (r.ok && init) {
      init.houseTomorrow = pickedPlot;
      const plot = PLOT_BY_ID.get(pickedPlot);
      builtView(plot ? `in the ${quarterOf(plot.x, plot.z)}` : '', stormStart(init.current + 1).name, true);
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
  if (!['build', 'map', 'board', 'share', 'share-open', 'login'].includes(act ?? '')) nextView();
  if (act === 'ranked') void runStorm(true);
  else if (act === 'practice') void runStorm(false);
  else if (act === 'build') void openBuild();
  else if (act === 'board') void openBoard();
  else if (act === 'map') void openMap();
  else if (act === 'login') showLoginPrompt();
  else if (act === 'today' && init?.todayUrl) navigateTo(init.todayUrl);
  else if (act === 'share-open') {
    const box = $('sharebox');
    box.hidden = !box.hidden;
    if (!box.hidden) {
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      document.querySelector<HTMLTextAreaElement>('#note')?.focus();
    }
  } else if (act === 'back' || act === 'home') {
    if (init) world.showTown(buildTown(init.day, init.plots));
    world.demo();
    renderIntro();
  } else if (act === 'share') {
    b.disabled = true;
    const note = document.querySelector<HTMLTextAreaElement>('#note')?.value ?? '';
    try {
      const r = await api.share(note);
      say(r.message);
      b.textContent = '✓ Posted to Storm Reports';
    } catch (err) {
      say(err instanceof ApiError ? err.message : 'Could not post. Try again.');
      b.disabled = false;
    }
  }
});

// ---------- boot ----------
/** Set by the feed card so a tap there drops the player straight into a storm. */
const takeAutoplay = () => {
  const v = store.get('fb-autoplay');
  store.set('fb-autoplay', null);
  return v !== null && Date.now() - Number(v) < 60_000;
};

const boot = async () => {
  try {
    init = await api.init();
    const i = init;
    world.setUser(i.username);
    town = buildTown(i.day, i.plots);
    world.showTown(town);
    world.demo();
    const autoplay = takeAutoplay();
    // Just signed in after a logged-out storm: save it under the Reddit username now.
    const pending = loadPending(i.day);
    if (i.username && !i.played && pending && i.canSaveTrial) {
      store.set('fb-pending', null);
      const local = localResult(pending.run.seq);
      try {
        renderEnd('ranked', await saveStorm(pending.run), local, '');
        say('Your storm is saved!');
      } catch (err) {
        renderIntro();
        say(err instanceof ApiError ? err.message : 'Could not save that storm. Play today’s storm instead!');
      }
      return;
    }
    if (autoplay && !i.played && i.day === i.current) {
      void runStorm(true);
      return;
    }
    renderIntro();
  } catch (e) {
    $('loading').innerHTML = `<h1>Funnelburg</h1><p class="muted">${esc(e instanceof Error ? e.message : 'Could not load the town.')}</p><div class="stack"><button class="primary" type="button" id="retry">Try again</button></div>`;
    $('retry').addEventListener('click', () => void boot());
  }
};
world.showTown(buildTown(1, {}));
world.demo();
void boot();

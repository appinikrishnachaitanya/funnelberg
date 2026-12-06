import '@fontsource/lilita-one/latin-400.css';
import { navigateTo, requestExpandedMode } from '@devvit/web/client';
import type { InitResponse } from '../shared/api';
import { api } from './net';

const $ = (id: string) => document.getElementById(id);
let info: InitResponse | null = null;

/** Opens the game. From today's post it drops straight into a storm. */
const open = (e: MouseEvent) => {
  const i = info;
  if (i && i.day !== i.current && i.todayUrl) return navigateTo(i.todayUrl);
  if (!i || (!i.played && i.day === i.current)) {
    try {
      localStorage.setItem('fb-autoplay', String(Date.now()));
    } catch {
      /* storage blocked: the game opens on its welcome screen instead */
    }
  }
  requestExpandedMode(e, 'game');
};
document.querySelector('.scene')?.addEventListener('click', (e) => open(e as MouseEvent));

const set = (id: string, text: string) => {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
};

const load = async () => {
  try {
    const i = (info = await api.init());
    const old = i.day !== i.current;
    const day = $('day');
    if (day) day.textContent = `#${i.day}`;
    if (old) {
      set('live', `📅 From ${i.current - i.day === 1 ? 'yesterday' : `${i.current - i.day} days ago`}`);
      $('live')?.classList.add('old');
    } else set('live', i.storms ? `🌪️ ${i.storms} ${i.storms === 1 ? 'storm' : 'storms'} today` : '🌪️ New town today');
    set('sub', i.builders ? `🏘️ Built by ${i.builders} ${i.builders === 1 ? 'redditor' : 'redditors'}` : '🏘️ A brand-new town');
    // The House Report comes first: how did your house do in today's town?
    const h = i.houseReport;
    if (h) {
      const verdict = h.storms === 0 ? 'Your house is standing. No storms yet.' : h.hits === 0 ? `🏆 Your house survived all ${h.storms} storms!` : `🏠 Your house survived ${h.storms - h.hits} of ${h.storms} storms.`;
      set('mine', h.firstBy ? `${verdict} First flattened by u/${h.firstBy}.` : verdict);
    } else if (i.played && !old) set('mine', `Your storm today: ${i.played.tier} · ${i.played.pct}% flattened`);
    const play = $('play');
    if (play) {
      if (old) play.textContent = i.todayUrl ? '🌪️ Play today’s town' : '🌪️ Open this town';
      else if (i.played) play.textContent = i.houseTomorrow ? '🏆 See leaderboards' : '🏗️ Build tomorrow’s house';
      else play.textContent = i.username ? '🌪️ Play today’s storm' : '🌪️ Try today’s storm';
    }
  } catch {
    /* the card still works without data */
  }
};
void load();

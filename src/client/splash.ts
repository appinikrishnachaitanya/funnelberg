import '@fontsource/lilita-one/latin-400.css';
import { requestExpandedMode } from '@devvit/web/client';
import { api } from './net';

const $ = (id: string) => document.getElementById(id);

$('play')?.addEventListener('click', (e) => requestExpandedMode(e, 'game'));

const load = async () => {
  try {
    const i = await api.init();
    const day = $('day');
    if (day) day.textContent = `#${i.day}`;
    const live = $('live');
    if (live) live.textContent = i.storms ? `🌪️ ${i.storms} ${i.storms === 1 ? 'storm' : 'storms'} today` : '🌪️ New town today';
    const sub = $('sub');
    if (sub) {
      sub.textContent = i.builders ? `🏘️ Built by ${i.builders} ${i.builders === 1 ? 'redditor' : 'redditors'}` : '🏘️ A brand-new town';
      sub.hidden = false;
    }
    const mine = $('mine');
    if (mine && i.houseToday) {
      const h = i.houseToday;
      mine.textContent = h.storms ? `🏠 Your house survived ${h.storms - h.hits} of ${h.storms} storms` : '🏠 Your house is standing. For now.';
      mine.hidden = false;
    } else if (mine && i.played) {
      mine.textContent = `Your storm today: ${i.played.tier} · ${i.played.pct}%`;
      mine.hidden = false;
    }
    const play = $('play');
    if (play && i.played) play.textContent = '🏆 See results · build tomorrow';
  } catch {
    /* the card still works without data */
  }
};
void load();

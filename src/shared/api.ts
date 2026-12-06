import type { HouseStyle, PlotOwner } from './game';

/** Competition ranking: equal scores share a rank (1, 2, 2, 4). */
export type LeaderEntry = { rank: number; name: string; score: number; tier: string; pct: number };
export type HouseEntry = { rank: number; name: string; storms: number; hits: number };
export type StormBoard = { players: number; top: LeaderEntry[]; me: LeaderEntry | null };
export type HouseBoard = { houses: number; top: HouseEntry[]; me: HouseEntry | null };
export type BoardResponse = { type: 'board'; day: number; storms: StormBoard; houses: HouseBoard };

export type StormResult = {
  score: number;
  pct: number;
  tier: string;
  rank: number;
  players: number;
  /** Named houses this storm flattened. */
  victims: string[];
  streak: number;
};

export type MyHouse = {
  day: number;
  plot: string;
  storms: number;
  hits: number;
  /** First player whose storm flattened it. */
  firstBy: string | null;
};

export type InitResponse = {
  type: 'init';
  day: number;
  username: string | null;
  /** Player-owned plots in today's town. */
  plots: Record<string, PlotOwner>;
  storms: number;
  builders: number;
  played: StormResult | null;
  streak: number;
  /** The house this player built for today (if any) and how it is holding up. */
  houseToday: MyHouse | null;
  /** Plot this player already claimed for tomorrow. */
  houseTomorrow: string | null;
  board: BoardResponse;
  /** Today's day number (a shared post may be an older town). */
  current: number;
  /** Permalink to today's post when this post is an older town, else null. */
  todayUrl: string | null;
  /** The player's house standing in today's town (built yesterday): the House Report. */
  houseReport: MyHouse | null;
  /** When the next town is posted (ms since epoch). */
  nextTownAt: number;
  /** Signed in: the server knows a logged-out storm of theirs that can be saved now. */
  canSaveTrial: boolean;
};

export type TomorrowResponse = {
  type: 'tomorrow';
  day: number;
  taken: Record<string, PlotOwner>;
  mine: string | null;
};

/** A ranked storm, replayed and verified by the server (see verifyStorm). */
export type StormRequest = { seq: string[]; times: number[]; track: number[] };
export type MapResponse = { type: 'map'; day: number; storms: number; heat: Record<string, number>; mine: number[] };
export type BuildRequest = { plot: string; style: HouseStyle; color: number };
export type BuildResponse = { type: 'build'; ok: boolean; message: string; plot?: string };
export type ShareResponse = { type: 'share'; ok: boolean; message: string };
export type ErrorResponse = { status: 'error'; message: string };

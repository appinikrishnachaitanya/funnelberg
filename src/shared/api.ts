import type { HouseStyle, PlotOwner } from './game';

export type LeaderEntry = { name: string; score: number; tier: string; pct: number };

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
  leaderboard: LeaderEntry[];
  survivors: { name: string; storms: number; hits: number }[];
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

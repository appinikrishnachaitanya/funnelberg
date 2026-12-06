# 🌪️ Funnelburg

**Build your house today. Tomorrow, everyone's tornado comes for it.**

![Funnelburg feed card](docs/feed-card.png)

![A storm tearing through town](docs/storm.png)

Funnelburg is a daily game for Reddit, built on Devvit Web for Reddit's Game of the Day Hackathon.
Every day the community builds a toy town together, and then everyone takes turns flattening it as a tornado.

## How a day plays (about 70 seconds)

1. **Storm (60 s).** Drag to steer a tiny tornado through today's town. Swallow gnomes, bins and cows to grow,
   then trees, cars, houses, barns, the water tower and finally town hall. One ranked storm a day, unlimited practice.
2. **Build (10 s).** Place your house in *tomorrow's* town, with your username on a sign. Pick your spot:
   tomorrow's storm always forms in a known corner, so hide far away, or build in the open for glory.
3. **Come back tomorrow.** *Did my house survive?* See how many storms it lived through, and who flattened it first.

Two ways to win every day: 🌪️ **biggest storm** and 🏠 **last house standing**.

🗺️ **Storm map.** Every ranked storm's route is added to a shared heat map of the day's town. Players see where
the whole subreddit's storms went (and their own route as a white line), plus the calmest corner: the best tip for
where to build tomorrow.

## The daily loop, screen by screen

- **Play straight from the feed.** Tapping the feed card drops you into today's storm. Logged-out visitors can try a
  full storm; signing in with Reddit saves it under their username and unlocks building.
- **Storm Report → build tomorrow's house.** One card with your tier, % flattened and rank, and *Build tomorrow's
  house* as the next step. After placing it you see your house and a live *Next town in 8h 24m* countdown.
- **House Report on return.** The feed card and welcome screen open with how your house did: *Your house survived
  12 of 14 storms. First flattened by u/name.* Older posts say which day they're from and link to today's town.
- **Two live leaderboards.** Biggest storms and last houses standing refresh after a ranked run and whenever the board
  opens, show your rank even outside the top 10, and share ranks on ties (1, 2, 2, 4).
- **One discussion per town.** The pinned Storm Reports comment asks *Where did you build, and did that corner actually
  hold up?* Sharing is always an explicit choice and posts a short result (with the corner you built in) as a reply.

## Why it fits Reddit

- **Async by design.** Your house is the mark you leave for the next player. Nobody has to be online at the same time.
- **Comments are a conversation.** Each daily post gets one pinned *Storm reports* comment. Players reply with their
  result plus an optional strategy note ("hid behind the water tower, survived 40 storms"), not the same word a thousand times.
- **Fresh every day without hand-made content.** The town layout is seeded by the day, and the houses are built by players.
- **A reason to return.** Your house's fate, your streak, and tomorrow's storm corner.

## Features

- 3D storm built with Three.js. Low-poly shapes drawn in code, so no image or model files to download.
  The game bundle is about 145 KB gzipped; the feed preview is under 20 KB.
- Tier ladder from Dust devil up to F6, physics debris, parachuting cows, screen shake, and synthesised sound (muted toggle).
- Touch joystick on phones, point-to-steer with a mouse, arrow keys on a keyboard.
- **Server-verified ranked storms.** The client sends the storm's route (position every quarter second) and the time of
  each swallow. The server times the run on its own clock, rebuilds the day's town and replays everything: the storm must
  start at the day's corner, never move faster than its size allows, and be close enough to, and big enough for, every
  object it swallows. One ranked storm per player per day is claimed atomically before any shared totals change.
- **Devvit Journeys**: storms report *started* and *completed*, so streaks and completions can show in Reddit's Games tab.
- **Scheduler**: a new town is posted automatically every day at 00:02 UTC, with its pinned storm-report comment.
- Score sharing follows the Devvit rules: results are posted as replies to the app's pinned comment, never as top-level comments.
- Storm map: routes are sampled every half second, merged server-side into a 28×28 heat grid in Redis, and drawn as a
  heat overlay on a top-down view of the town.
- Streaks, a daily leaderboard and a "last houses standing" board, all stored in Devvit Redis.

## Project layout

```
src/shared/game.ts      Town generator, tier rules and storm validation (used by client and server)
src/shared/api.ts       API types
src/server/             Hono server: /api routes, daily post, scheduler, menu, install trigger
src/client/splash.*     Lightweight feed preview (no 3D)
src/client/game.*       Full game UI
src/client/world.ts     Three.js scene: town, tornado, debris, build mode
src/client/audio.ts     Synthesised wind and effects
src/client/net.ts       API client, plus a `?mock` in-browser server for local testing
```

## Run it

Requires Node 22+ and a Reddit developer account.

```bash
npm install
npm run login      # devvit login
npm run dev        # devvit playtest: uploads and opens a test subreddit
```

Local testing without Reddit: `npm run build`, serve `dist/client`, and open `game.html?mock`.

Server tests (runs the real API routes against an in-memory fake of Devvit Redis and the Reddit API):

```bash
npm run test:server
```

Moderators can post the day's town manually from the subreddit menu ("Post today's Funnelburg"); otherwise the
scheduler does it, and installing the app creates the first post.

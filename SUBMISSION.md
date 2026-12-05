# Devpost submission draft: Funnelburg

**Tagline:** Build your house today. Tomorrow, everyone's tornado comes for it.

**Category:** Best Daily Game

## Inspiration

Daily games are usually solo: you solve the same puzzle as everyone else, then compare a number.
We wanted a daily game where the community *is* the content: what you leave behind today becomes someone else's game tomorrow.
A toy town that Redditors build together, and then take turns flattening, turned out to be that game.

## What it does

Every day Funnelburg posts a new town.

- **Storm (60 seconds):** drag to steer a tiny tornado. Swallow gnomes and cows to grow, then trees, cars, houses,
  barns, the water tower and town hall, climbing from Dust devil to F6. One ranked storm a day, unlimited practice.
- **Build (10 seconds):** place your house, with your username on it, in tomorrow's town. Tomorrow's storm always forms
  in a known corner, so builders hide far away or build in the open for glory.
- **Come back tomorrow:** "Did my house survive?" See how many storms it lived through and who flattened it first.

Two daily leaderboards: biggest storm, and last house standing.
The **storm map** lays every player's route over the town as a heat map, so you can see where the subreddit's storms
went today, find your own path, and spot the calmest corner to build in tomorrow.
Each post has one pinned *Storm reports* comment, and players reply with their result and an optional strategy note,
so the thread fills with stories ("hid behind the water tower and survived 40 storms") rather than a wall of identical scores.

## How we built it

- Devvit Web with a Hono server, Devvit Redis for towns, houses, scores and streaks.
- Three.js for the 3D town and tornado. Everything is drawn in code from simple shapes, so the game loads fast
  (about 145 KB gzipped) and the feed preview is a lightweight animated SVG.
- The town is generated from the day number, and players' houses take their plots, so every client and the server
  agree on the same town. The server replays each storm's swallow order to verify the score.
- Devvit Journeys report storm starts and completions; the scheduler posts each new town at midnight UTC.
- Sound is synthesised with the Web Audio API.

## Challenges

- **Balancing growth.** Early versions let a good player flatten 100% of the town, which meant no house ever survived.
  We tuned the growth curve, storm size and speed with a test bot until a perfect run lands around 70%, so where you
  build really matters.
- **Phones first.** Tap-to-steer felt wrong on touch screens, so phones get a virtual joystick. Build mode got its own
  top-down camera with drag-to-pan.

## What we're proud of

Every player leaves a mark that the next player meets: a house with their name on it, sitting in someone else's storm.

## What's next

Seasonal towns (snow, beach, Halloween), community-voted town themes, and house upgrades earned through streaks.

## Built with

devvit, devvit-web, typescript, three.js, hono, redis, vite, web-audio

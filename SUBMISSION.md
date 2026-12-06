# Funnelburg

**Build your house today. Tomorrow, everyone's tornado comes for it.**

Category: **Best Daily Game**

> Try it: [test subreddit link] · App: [developers.reddit.com app link] · Demo video: [link]

---

## The pitch in one breath

Every day, Reddit builds a toy town together, one house per player, each with its owner's username on a sign. Then everyone takes a turn flattening it as a tornado. You come back tomorrow for one reason: **did my house survive?**

## Inspiration

Daily games are usually solo: you solve the same puzzle as everyone else, then compare a number. We wanted a daily game where **the community is the content**, where what you leave behind today becomes someone else's game tomorrow.

A tornado tearing through a town is the most fun way we could think of to make that tangible. It's instant spectacle in the feed, and every house it lifts belongs to a real redditor.

## What it does

**One minute a day, two ways to play:**

1. **Storm (60 seconds).** Drag to steer a tiny tornado through today's town. Swallow garden gnomes and cows to grow, then trees, cars, houses, barns, the water tower and finally town hall, climbing from Dust devil to F6. Physics debris flies, cows parachute safely back down, and toasts pop up as you flatten u/someone's house.
2. **Build (10 seconds).** Place your house in *tomorrow's* town with your name on it. Tomorrow's storm always forms in a known corner, so you choose: hide far away, or build in the open for glory.

**Then the loop pulls you back:**

- **Play straight from the feed.** Tap the card and you're in the storm. Logged-out visitors can play a full storm, and signing in with Reddit saves it under their username.
- **Storm Report.** Your tier, % flattened and rank on one card, with *Build tomorrow's house* as the next step and a live *Next town in 8h 24m* countdown once you've placed it.
- **House Report.** The feed card and welcome screen open with the answer: *"Your house survived 12 of 14 storms. First flattened by u/tornado_tina."*
- **Two live leaderboards.** 🌪️ Biggest storms and 🏠 Last houses standing, with your own rank even outside the top 10. Ties share a rank.
- **Storm map.** Every ranked storm's route, laid over the town as a heat map, with your own route as a white line and the calmest corner called out as a building tip.
- **One discussion per town.** Each daily post has a pinned Storm Reports comment asking *"Where did you build, and did that corner actually hold up?"* Sharing is always the player's choice and posts a short result, including the corner they built in, as a reply.

## How it fits what Reddit asked for

| Criterion | How Funnelburg delivers |
|---|---|
| **Delightful UX** | One verb: drag. A coaching hint fades on the first touch, and "Too big! Grow to F3 to swallow houses" teaches the rules as you play. Touch joystick on phones, point-to-steer with a mouse. Synthesised sound, screen shake, tier-up fanfares, parachuting cows. |
| **Polish** | Cinematic lighting with soft shadows (on phones too), a twisting textured funnel, a detailed low-poly town. The game loads at about 150 KB compressed and the feed card at about 60 KB. Tested from phone to desktop. |
| **Reddit-y** | Async by design: your house is the mark you leave for the next player. Usernames on houses, storm reports as replies under one pinned comment, and a reason to talk about strategy rather than repeat a score. |
| **Daily content** | The town is generated from the day and built by players, so it is never the same twice and needs no hand-made content. The daily post is published automatically by the scheduler. |

## How we built it

- **Devvit Web** with a Hono server, and **Devvit Redis** for towns, houses, scores, streaks, leaderboards and the storm map.
- **Three.js** for the 3D world. Every object is built from simple parts and baked into a single coloured mesh, which cuts draw calls enough for richer models and real shadows on phones. No image or model files.
- **A shared town generator.** The client and server build the identical town from the day number plus players' houses.
- **Server-verified ranked storms.** The client sends its route (a position every quarter second) and the time of every swallow. The server times the run on its own clock and replays it: the storm must start at the day's corner, never move faster than its size allows, and be close enough to, and big enough for, everything it swallows. One ranked storm per player per day is claimed atomically before any shared totals change.
- **Devvit Journeys** report storm starts and completions for streaks in the Games tab; the **scheduler** posts each new town; score sharing follows the Devvit rules (replies to the app's pinned comment).
- **Web Audio** synthesises the wind and effects, and the feed card is a lightweight animated render of the 3D game.
- **Tests:** server tests run the real API routes against an in-memory fake of Devvit Redis and the Reddit API, including forged runs, duplicate submissions and concurrent plot claims. CI runs typecheck, lint, build and tests on every push.

## Challenges we ran into

- **Balance.** Our first build let a skilled player flatten the whole town, which meant no house ever survived and building stopped mattering. We tuned the growth curve, storm size and speed with a test bot until a perfect run lands around 70–80%, so where you build genuinely matters.
- **Fair scores without trusting the client.** Replaying every ranked storm on the server meant designing a route format light enough to send, yet strict enough to reject teleporting, early finishes and impossible swallows. It also had to never reject an honest player, which we checked at 30, 5 and even 1 frame per second.
- **Phones first.** Tap-to-steer felt wrong on touch screens, so phones get a virtual joystick. Build mode got its own top-down camera with drag-to-pan, and the art pipeline was rebuilt so shadows run on mobile.

## What we're proud of

Every player leaves a mark that the next player meets: a house with their name on it, sitting in someone else's storm. And the morning-after moment, *"Your house survived 12 of 14 storms"*, is a reason to come back that no solo puzzle can give.

## What's next

Seasonal towns (snow, beach, Halloween), community-voted themes for tomorrow's town, house upgrades earned through streaks, and subreddit-vs-subreddit storm weekends.

## Built with

devvit · devvit-web · typescript · three.js · hono · redis · vite · web-audio

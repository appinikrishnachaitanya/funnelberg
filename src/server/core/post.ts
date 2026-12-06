import { context, reddit } from '@devvit/web/server';
import { dayNumber, stormStart } from '../../shared/game';
import {
  getPinned,
  getPlots,
  getPostForDay,
  setPinned,
  setPostDay,
  tryLock,
  unlock,
} from './store';

/**
 * Makes sure today's post has its pinned storm-report comment (players' results are posted
 * under it as replies). Safe to call repeatedly: it repairs a comment that failed earlier.
 */
const ensurePinned = async (day: number, postId: string) => {
  if (await getPinned(day)) return true;
  if (!(await tryLock(`pin:${day}`, 60))) return false;
  try {
    const tomorrow = stormStart(day + 1).name;
    const comment = await reddit.submitComment({
      id: postId as `t3_${string}`,
      runAs: 'APP',
      text:
        `🌪️ **Storm reports for Funnelburg #${day}**\n\n` +
        `**Where did you build, and did that corner actually hold up?**\n\n` +
        `Share your storm from the game (it posts here as a reply), or just tell us how your house fared. ` +
        `The storm map in the game shows where everyone's storms went today.\n\n` +
        `Tip for builders: tomorrow's storm forms in the **${tomorrow}**.`,
    });
    // Save first: sharing works even if pinning the comment fails.
    await setPinned(day, comment.id);
    try {
      await comment.distinguish(true);
    } catch (err) {
      console.error(
        `Could not pin the storm-report comment for day ${day}:`,
        err
      );
    }
    return true;
  } catch (err) {
    console.error(
      `Storm-report comment failed for day ${day} in r/${context.subredditName}:`,
      err
    );
    return false;
  } finally {
    await unlock(`pin:${day}`);
  }
};

/**
 * Creates the daily Funnelburg post once per day, and (re)creates its pinned comment if it is
 * missing. The scheduler, the moderator menu and the install trigger can all call this safely.
 */
export const createDailyPost = async (day = dayNumber()) => {
  let id = await getPostForDay(day);
  let created = false;
  if (!id) {
    if (!(await tryLock(`post:${day}`, 120))) {
      id = await getPostForDay(day);
      if (!id) throw new Error(`Funnelburg #${day} is already being created`);
    } else {
      try {
        const builders = Object.keys(await getPlots(day)).length;
        const title =
          builders > 0
            ? `Funnelburg #${day}: ${builders} ${builders === 1 ? 'redditor' : 'redditors'} built this town. Flatten it.`
            : `Funnelburg #${day}: a brand-new town. Flatten it, then build tomorrow's.`;
        const post = await reddit.submitCustomPost({
          title,
          entry: 'default',
          postData: { day },
          textFallback: {
            text: `Funnelburg #${day}. Open this post in the Reddit app or on new Reddit to play.`,
          },
        });
        await setPostDay(day, post.id);
        id = post.id;
        created = true;
      } finally {
        await unlock(`post:${day}`);
      }
    }
  }
  const pinned = await ensurePinned(day, id);
  return { id, created, pinned };
};

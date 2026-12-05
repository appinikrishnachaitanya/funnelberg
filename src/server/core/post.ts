import { context, reddit } from '@devvit/web/server';
import { dayNumber, stormStart } from '../../shared/game';
import { getPlots, getPostForDay, setPinned, setPostDay } from './store';

/**
 * Creates the daily Funnelburg post (once per day) and its pinned storm-report
 * comment, which players' results are posted under as replies.
 */
export const createDailyPost = async (day = dayNumber()) => {
  const existing = await getPostForDay(day);
  if (existing) return { id: existing, created: false };

  const builders = Object.keys(await getPlots(day)).length;
  const title =
    builders > 0
      ? `Funnelburg #${day}: ${builders} ${builders === 1 ? 'redditor' : 'redditors'} built this town. Flatten it.`
      : `Funnelburg #${day}: a brand-new town. Flatten it, then build tomorrow's.`;

  const post = await reddit.submitCustomPost({
    title,
    entry: 'default',
    postData: { day },
    textFallback: { text: `Funnelburg #${day}. Open this post in the Reddit app or on new Reddit to play.` },
  });
  await setPostDay(day, post.id);

  try {
    const tomorrow = stormStart(day + 1).name;
    const comment = await reddit.submitComment({
      id: post.id,
      runAs: 'APP',
      text:
        `🌪️ **Storm reports for Funnelburg #${day}**\n\n` +
        `Reply here with how your storm went, or how your house held up. ` +
        `Which corner did you hide in? Who flattened you?\n\n` +
        `Tip for builders: tomorrow's storm forms in the **${tomorrow}**.`,
    });
    await comment.distinguish(true);
    await setPinned(day, comment.id);
  } catch (err) {
    console.error(`Pinned comment failed for day ${day} in r/${context.subredditName}:`, err);
  }
  return { id: post.id, created: true };
};

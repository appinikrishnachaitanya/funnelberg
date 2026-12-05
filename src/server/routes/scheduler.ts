import { Hono } from 'hono';
import { createDailyPost } from '../core/post';

export const scheduler = new Hono();

/** Runs every day just after midnight UTC and publishes the new town. */
scheduler.post('/daily-post', async (c) => {
  try {
    const post = await createDailyPost();
    return c.json({ status: 'success', message: `daily post ${post.id} (created: ${post.created})` }, 200);
  } catch (error) {
    console.error(`Daily post failed: ${error}`);
    return c.json({ status: 'error', message: 'daily post failed' }, 500);
  }
});

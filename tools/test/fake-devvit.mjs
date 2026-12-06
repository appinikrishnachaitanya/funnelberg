// In-memory stand-in for @devvit/web/server, used only by the local server tests.
const kv = new Map(), hashes = new Map(), zsets = new Map();
const h = (k) => { if (!hashes.has(k)) hashes.set(k, new Map()); return hashes.get(k); };
const z = (k) => { if (!zsets.has(k)) zsets.set(k, new Map()); return zsets.get(k); };
export const redis = {
  get: async (k) => kv.get(k),
  del: async (...ks) => { for (const k of ks) kv.delete(k); },
  set: async (k, v, opts = {}) => { if (opts.nx && kv.has(k)) return undefined; kv.set(k, v); return 'OK'; },
  hDel: async (k, fs) => { let n = 0; for (const f of fs) n += h(k).delete(f) ? 1 : 0; return n; },
  incrBy: async (k, n) => { const v = Number(kv.get(k) ?? 0) + n; kv.set(k, String(v)); return v; },
  hGet: async (k, f) => h(k).get(f),
  hGetAll: async (k) => Object.fromEntries(h(k)),
  hSet: async (k, o) => { for (const [f, v] of Object.entries(o)) h(k).set(f, v); return Object.keys(o).length; },
  hSetNX: async (k, f, v) => { if (h(k).has(f)) return 0; h(k).set(f, v); return 1; },
  hIncrBy: async (k, f, n) => { const v = Number(h(k).get(f) ?? 0) + n; h(k).set(f, String(v)); return v; },
  zAdd: async (k, ...ms) => { for (const m of ms) z(k).set(m.member, m.score); return ms.length; },
  zCard: async (k) => z(k).size,
  zScore: async (k, m) => z(k).get(m),
  zRange: async (k, start, stop, opts = {}) => {
    let rows = [...z(k)].map(([member, score]) => ({ member, score })).sort((a, b) => a.score - b.score);
    if (opts.by === 'score') {
      const lo = start === '-inf' ? -Infinity : Number(start), hi = stop === '+inf' ? Infinity : Number(stop);
      return rows.filter((r) => r.score >= lo && r.score <= hi);
    }
    if (opts.reverse) rows = rows.reverse();
    return rows.slice(Number(start), Number(stop) === -1 ? undefined : Number(stop) + 1);
  },
};
export const context = { postId: 't3_post1', postData: undefined, subredditName: 'funnelburg_dev' };
export const state = { user: 'alice', comments: [], posts: [], failUserComment: false, failAppComment: false };
let n = 0;
export const reddit = {
  getCurrentUsername: async () => state.user,
  submitCustomPost: async (o) => { const p = { id: `t3_p${++n}`, ...o }; state.posts.push(p); return p; },
  submitComment: async (o) => {
    if (o.runAs === 'USER' && state.failUserComment) throw new Error('user scope not granted');
    if (o.runAs === 'APP' && state.failAppComment) throw new Error('comment service down');
    const c = { ...o, parentId: o.id, id: `t1_c${++n}`, distinguished: false, distinguish: async (sticky) => { c.distinguished = true; c.sticky = sticky; } };
    state.comments.push(c);
    return c;
  },
};
export const createServer = () => null;
export const getServerPort = () => 0;

// 沒有後端：在瀏覽器直接連 AI，key 只送到使用者選的那一家
import { makeProviders } from './providers.js';
const P = makeProviders({ anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com', gemini: 'https://generativelanguage.googleapis.com' }, { 'anthropic-dangerous-direct-browser-access': 'true' });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const why = e => e instanceof TypeError ? '連不上這家 AI，請檢查網路，或公司網路有沒有擋' : e.message;
export async function api(path, init = {}) {
  if (path === '/api/info') return json({ local: false });
  const q = JSON.parse(init.body), p = P[q.provider];
  if (path === '/api/crawl') return json({ error: '線上版不能自動讀網站' }, 400);
  if (!p) return json({ error: '不支援的 AI' }, 400);
  if (path === '/api/models') { try { return json(await p.models(q.key)); } catch (e) { return json({ error: why(e) }, 400); } }
  const enc = new TextEncoder();
  return new Response(new ReadableStream({ async start(c) { const send = o => c.enqueue(enc.encode(JSON.stringify(o) + '\n'));
    try { for await (const t of p.run({ key: q.key, model: q.model, system: q.system, user: q.user, signal: init.signal })) send({ t }); send({ done: true }); c.close(); }
    catch (e) { if (init.signal?.aborted) return c.error(e); send({ error: why(e) }); c.close(); } } }));
}

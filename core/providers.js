// 連 Claude、OpenAI、Gemini 的共用程式（瀏覽器與 node 共用，不可 import node 模組）
async function fail(r) {
  const t = await r.text(); let m = t.slice(0, 300);
  try { const j = JSON.parse(t); m = j.error?.message || j[0]?.error?.message || m; } catch {}
  const hint = r.status === 401 || r.status === 403 ? 'key 不正確或沒有權限。' : r.status === 429 ? '額度用完或太頻繁，請稍後再試。' : '';
  return new Error(`${hint}（${r.status}）${m}`);
}
async function* sse(r) {
  const d = new TextDecoder(); let b = '';
  const rd = r.body.getReader();
  for (;;) {
    const x = await rd.read(); if (x.done) break; b += d.decode(x.value, { stream: true }); let i;
    while ((i = b.search(/\r?\n/)) >= 0) { const l = b.slice(0, i); b = b.slice(i + (b[i] === '\r' ? 2 : 1)); if (l.startsWith('data:')) { const t = l.slice(5).trim(); if (t && t !== '[DONE]') yield JSON.parse(t); } }
  }
  if (b.startsWith('data:')) { const t = b.slice(5).trim(); if (t && t !== '[DONE]') yield JSON.parse(t); }
}
export const CUT = '內容太長，被模型截斷了。請換一個模型，或減少任務數量再試。';
export const NO = '模型拒絕了這次請求，請調整描述或換一個模型。';

/** base：各家網址；extra：瀏覽器直連 Claude 時要多帶的標頭 */
export const makeProviders = (BASE, extra = {}) => ({
  anthropic: {
    async models(key) {
      const r = await fetch(`${BASE.anthropic}/v1/models?limit=100`, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', ...extra }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw await fail(r);
      const ids = (await r.json()).data.map(m => m.id);
      return { ids, best: ids.find(i => i === 'claude-opus-5-6') || ids.find(i => /opus/.test(i)) || ids[0] };
    },
    async *run({ key, model, system, user, signal }) {
      const r = await fetch(`${BASE.anthropic}/v1/messages`, { method: 'POST', signal, headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', ...extra, 'content-type': 'application/json' }, body: JSON.stringify({ model, max_tokens: 64000, stream: true, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: user }] }) });
      if (!r.ok) throw await fail(r);
      for await (const e of sse(r)) {
        if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') yield e.delta.text;
        if (e.type === 'error') throw new Error(e.error?.message || '連線中斷');
        if (e.type === 'message_delta' && e.delta.stop_reason === 'max_tokens') throw new Error(CUT);
        if (e.type === 'message_delta' && e.delta.stop_reason === 'refusal') throw new Error(NO);
      }
    }
  },
  openai: {
    async models(key) {
      const r = await fetch(`${BASE.openai}/v1/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw await fail(r);
      const ids = (await r.json()).data.filter(m => /^(gpt|o\d)/.test(m.id) && !/audio|realtime|image|tts|transcribe|search|embedding|instruct|codex|moderation/.test(m.id)).sort((a, b) => (b.created || 0) - (a.created || 0)).map(m => m.id);
      return { ids, best: ids.find(i => /^gpt-/.test(i) && !/mini|nano|pro/.test(i)) || ids[0] };
    },
    async *run({ key, model, system, user, signal }) {
      const r = await fetch(`${BASE.openai}/v1/responses`, { method: 'POST', signal, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ model, instructions: system, input: user, stream: true, store: false }) });
      if (!r.ok) throw await fail(r);
      for await (const e of sse(r)) {
        if (e.type === 'response.output_text.delta') yield e.delta;
        if (e.type === 'response.refusal.done') throw new Error(NO);
        if (e.type === 'response.incomplete') throw new Error(CUT);
        if (e.type === 'error' || e.type === 'response.failed') throw new Error(e.message || e.response?.error?.message || '連線中斷');
      }
    }
  },
  gemini: {
    async models(key) {
      const r = await fetch(`${BASE.gemini}/v1beta/models?pageSize=1000`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw await fail(r);
      const ver = s => +(/gemini-(\d+(?:\.\d+)?)/.exec(s)?.[1] || 0);
      const ids = (await r.json()).models.filter(m => m.supportedGenerationMethods?.includes('generateContent')).map(m => m.name.replace('models/', '')).filter(i => /^gemini-/.test(i) && !/image|tts|audio|live|embedding|robotics|computer/.test(i)).sort((a, b) => ver(b) - ver(a) || a.length - b.length);
      return { ids, best: ids.find(i => /pro/.test(i) && ver(i) >= ver(ids[0]) - 0.5) || ids[0] };
    },
    async *run({ key, model, system, user, signal }) {
      const r = await fetch(`${BASE.gemini}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, { method: 'POST', signal, headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }] }) });
      if (!r.ok) throw await fail(r);
      for await (const e of sse(r)) {
        if (e.error) throw new Error(e.error.message);
        if (e.promptFeedback?.blockReason) throw new Error(NO);
        const c = e.candidates?.[0];
        for (const p of c?.content?.parts || []) if (p.text && !p.thought) yield p.text;
        if (c?.finishReason === 'MAX_TOKENS') throw new Error(CUT);
        if (c?.finishReason && !['STOP', 'FINISH_REASON_UNSPECIFIED'].includes(c.finishReason)) throw new Error(NO);
      }
    }
  }
});




export const LIMITS = { personality: 2000, greeting: 1000, global: 20000, task: 20000 };
/** 換行算兩個字，抓保守，避免貼進後台才發現超過。 */
export const count = s => (s || '').replace(/\r\n?/g, '\n').replace(/\n/g, '\n\n').length;
const NAMES = { personality: '個性', greeting: 'Greeting', global: '通用規則' };
// 壞示範、禁語說明不算違規
const plain = s => (s || '').split('\n').filter(l => !/✗|不要|不可|不說|不用|禁|避免|別說|しない|使わない|言わない|never|don't|do not|avoid/i.test(l)).join('\n');
const norm = s => (s || '').normalize('NFKC').replace(/[,，\s\-‐–—()]/g, '').toLowerCase();

export function check(s, source = '') {
  const out = [];
  const add = (level, where, msg) => out.push({ level, where, msg });
  const parts = [['personality', NAMES.personality, s.personality], ['greeting', NAMES.greeting, s.greeting], ['global', NAMES.global, s.global],
    ...(s.tasks || []).map(t => ['task', `任務「${t.name}」`, t.text])];
  if (!(s.tasks || []).length) add('error', '任務', '沒有任何任務');
  const nsrc = norm(source);
  for (const [k, name, text] of parts) {
    if (!text) { add('error', name, '沒有內容'); continue; }
    const n = count(text), max = LIMITS[k];
    if (n > max) add('error', name, `${n} 字，超過上限 ${max} 字，請刪減到 ${Math.floor(max * 0.9)} 字以內`);
    if (/\{\{|\bXXX\b|\bTBD\b|OOO|〇〇〇|\[(?:填入|請填|待補)/.test(text)) add('error', name, '還有沒填的空格（XXX、{{ }} 之類）');
    const p = plain(text);
    if (k !== 'greeting' && !(text.includes('✗') && text.includes('✓')) && k !== 'task') add('warn', name, '沒有 ✗／✓ 對照示範，形容詞會被各自解讀');
    if (k === 'task' && !/✓|示範|例|Example|デモ/i.test(text)) add('warn', name, '沒有對話示範');
    if (/有什麼(?:可以|需要)(?:為|幫)[您你]|還有什麼(?:需要|可以)|How can I help you|何かお手伝い|ほかに何か/i.test(p)) add('warn', name, '用了空泛的收尾問句');
    if (source) {
      for (const u of new Set(text.match(/https?:\/\/[^\s)）」』"'<>，。、]+/g) || []))
        if (!nsrc.includes(norm(u.replace(/\/$/, '')))) add('error', name, `這個網址不在來源資料裡：${u}`);
      const phones = text.match(/\b0\d{1,3}[-\s)]?\d{3,4}[-\s]?\d{3,4}\b/g) || [];
      for (const t of new Set(phones)) if (!nsrc.includes(norm(t))) add('error', name, `這支電話不在來源資料裡：${t}`);
    }
    const money = new Set(p.match(/(?:NT\$|US\$|[$¥￥])\s?\d[\d,]*|\d[\d,]*\s?(?:元|円)/g) || []);
    if (money.size) add('warn', name, `寫了價格（${[...money].slice(0, 3).join('、')}），建議移到知識庫，之後調價才不會講錯`);
    const hours = p.match(/\d{1,2}[:：]\d{2}\s*(?:-|–|~|～|到|至|から)\s*\d{1,2}[:：]\d{2}/g);
    if (hours) add('warn', name, `寫了營業時間（${hours[0]}），建議移到知識庫`);
  }
  if (/^\s*(?:\d+[.、]|[-•])/m.test(s.personality || '')) add('warn', NAMES.personality, '像規則清單；個性請寫成連續的人物描述');
  const crit = parts.reduce((a, [, , t]) => a + ((t || '').match(/CRITICAL|最優先|最高優先|最重要/g) || []).length, 0);
  if (crit > 4) add('warn', '整份', `標了 ${crit} 次「最重要」，等於沒有重點`);
  return out;
}


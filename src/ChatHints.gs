/**
 * 第一百二十八輪：AI 指令的容錯——原文、姓名核對提示、改用的名字、複製給 AI 改正的內容。**全部是純函式。**
 *
 * ⚠️ 這裏只提示，不代為選擇、不改指令、不阻止執行。
 */

const CHAT_SOURCE_CLIP_LENGTH = 120;
const CHAT_FIX_REQUEST_TEXT = '請照職事表助手的做法，改正以下指令。';

/** 顯示用的原文：合成一行，太長就截短。 */
function clipChatSource_(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > CHAT_SOURCE_CLIP_LENGTH ? t.slice(0, CHAT_SOURCE_CLIP_LENGTH) + '……' : t;
}

/** 「原文：……」；沒有原文 ⇒ 空白。 */
function chatSourceLine_(text) {
  const t = clipChatSource_(text);
  return t ? '原文：' + t : '';
}

/** 一個名字在文字中出現的位置。英文名要是完整的字（「Sun」不算在「Sunday」內）。 */
function findChatNameSpans_(source, name) {
  const key = String(name || '').trim();
  const latin = /^[ -~]+$/.test(normalizeIdInput_(key));
  if (chatKey_(key).length < 2) return [];
  const esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
  const body = latin ? normalizeIdInput_(key).toLowerCase().split(/\s+/).map(esc).join('\\s*') : chatKey_(key).split('').map(esc).join('\\s*');
  const re = new RegExp(latin ? '(^|[^a-z0-9])(' + body + ')(?![a-z0-9])' : '()(' + body + ')', 'g');
  const out = [];
  let m;
  while ((m = re.exec(source)) !== null) {
    out.push([m.index + m[1].length, m.index + m[0].length]);
    re.lastIndex = m.index + m[1].length + 1;
  }
  return out;
}

/**
 * 原文寫的是另一個人，而完全沒有這一行的人的名字 ⇒ 提示。部分姓名、同名、分不清 ⇒ 不提示。
 * @param {Object[]} people `readChatState_().people`
 * @param {string} nameTC 這一行的人
 * @param {string} was 「原本」寫的人（改職事表）；原文提到他不算
 * @param {string} sourceText 原文
 * @returns {string} 空字串＝不用提示
 */
function chatSourceHint_(people, nameTC, was, sourceText) {
  if (!nameTC || !String(sourceText || '').trim()) return '';
  const own = people.filter(function (p) { return p.nameTC === nameTC; });
  if (own.length === 0) return '';
  const source = normalizeIdInput_(String(sourceText)).toLowerCase().replace(/\s+/g, ' ');
  const namesOf = function (p) { return [p.nameTC, p.nameEN].concat(p.aliases).filter(Boolean); };
  const byName = {};
  people.forEach(function (p) {
    namesOf(p).forEach(function (n) {
      const k = chatKey_(n);
      if (!byName[k]) byName[k] = { name: n, people: [] };
      if (byName[k].people.indexOf(p) === -1) byName[k].people.push(p);
    });
  });
  let found = [];
  Object.keys(byName).forEach(function (k) {
    findChatNameSpans_(source, byName[k].name).forEach(function (span) { found.push({ from: span[0], to: span[1], people: byName[k].people }); });
  });
  // 短的名字包含在長的名字之內 ⇒ 只算長的
  found = found.filter(function (a) {
    return !found.some(function (b) { return b !== a && b.from <= a.from && b.to >= a.to && b.to - b.from > a.to - a.from; });
  });
  if (found.some(function (f) { return f.people.some(function (p) { return own.indexOf(p) !== -1; }); })) return '';
  // 這一行的人只寫了部分姓名（名字、或英文名其中一個字）⇒ 不提示
  let rest = source.split('');
  found.forEach(function (f) { for (let i = f.from; i < f.to; i++) rest[i] = '|'; });
  rest = rest.join('');
  const partial = own.some(function (p) {
    return namesOf(p).some(function (n) {
      const latin = /^[ -~]+$/.test(normalizeIdInput_(n));
      const parts = latin ? normalizeIdInput_(n).toLowerCase().split(/\s+/) : (chatKey_(n).length >= 3 ? [chatKey_(n).slice(-2)] : []);
      return parts.some(function (part) { return findChatNameSpans_(rest, part).length > 0; });
    });
  });
  if (partial) return '';
  const wasKey = chatKey_(was || '');
  const others = [];
  found.forEach(function (f) {
    if (f.people.length !== 1) return;
    const p = f.people[0];
    if (wasKey && namesOf(p).some(function (n) { return chatKey_(n) === wasKey; })) return;
    if (others.indexOf(p.nameTC) === -1) others.push(p.nameTC);
  });
  if (others.length > 0) return '請核對：姓名是' + nameTC + '，但原文寫的是' + others.join('、');
  const near = findChatNearName_(source, nameTC);
  return near ? '請核對：原文寫「' + near + '」，和名單上的' + nameTC + '差一個字' : '';
}

/**
 * 原文寫了一個和這個名字只差一個字的名字（AI 有時會自行改為名單上的人，而不問使用者）。
 * 只看三個字或以上的中文名字。只是姓不同的，之前已當作部分姓名，不會來到這裏。**純函式。**
 * @returns {string} 原文寫的那幾個字；空字串＝沒有
 */
function findChatNearName_(source, nameTC) {
  const name = chatKey_(nameTC);
  if (name.length < 3 || !/^[\u3400-\u9fff]+$/.test(name)) return '';
  const text = chatKey_(source);
  for (let i = 0; i + name.length <= text.length; i++) {
    const part = text.slice(i, i + name.length);
    if (!/^[\u3400-\u9fff]+$/.test(part)) continue;
    if (part.split('').filter(function (c, k) { return c !== name.charAt(k); }).length === 1) return part;
  }
  return '';
}

/** 兩個字串相差多少個字母（加、減、改各算一個）。 */
function chatEditDistance_(a, b) {
  let prev = [];
  for (let j = 0; j <= b.length; j++) prev.push(j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = cur;
  }
  return prev[b.length];
}

/** 建議的人：寫進指令之後只會配到這一個人的名字；沒有 ⇒ 空白（不出按鈕）。 */
function chatSuggestName_(state, person) {
  return [person.nameTC, person.nameEN].concat(person.aliases).filter(Boolean).filter(function (n) {
    return resolveChatPerson_(state, n).personId === person.personId;
  })[0] || '';
}

/** 貼上的文字中由「#指令」至「#完」的部分。欠頭或欠尾 ⇒ 全部原文。 */
function extractChatCommandText_(text) {
  const keep = [];
  let open = false;
  let broken = false;
  splitChatLines_(text).forEach(function (raw) {
    const line = cleanChatLine_(raw);
    if (line === '') return;
    const head = line.split(/[｜|]/)[0].replace(/\s+/g, '').replace(/^＃/, '#');
    if (head === '#指令') {
      broken = broken || open;
      open = true;
      keep.push(line);
    } else if (head === '#完') {
      broken = broken || !open;
      open = false;
      keep.push(line);
    } else if (open) {
      keep.push(line);
    }
  });
  return broken || open || keep.length === 0 ? String(text || '').trim() : keep.join('\n');
}

/** 給 AI 改正的內容：除了現有的遮蔽，確認碼亦一律略去。 */
function scrubChatFixText_(text) {
  return scrubChatText_(text).replace(/(確認碼?(?:是)?)[^\d\n｜]{0,4}\d{4}(?![-\d])/g, '$1（已略去）')
    .replace(/(內容\s*[=＝]\s*)\d{4}(?![-\d])/g, '$1（已略去）');
}

/** 一行結果在〔複製給 AI 改正〕的內容。有問題或有提示的行附原文。 */
function chatFixRowLines_(r) {
  const out = [[r.batch + ' 第 ' + r.no + ' 行', r.statusText, r.action, r.nameTC, r.reason].filter(Boolean).join('｜')];
  const problem = ['不合格', '有矛盾', '失敗', '未執行'].indexOf(r.statusText) !== -1 || !!r.hint;
  if (problem && r.sourceText) out.push('　' + chatSourceLine_(r.sourceText));
  if (r.hint) out.push('　' + r.hint);
  (r.lines || []).forEach(function (x) { out.push('　' + x); });
  return out.map(scrubChatFixText_);
}

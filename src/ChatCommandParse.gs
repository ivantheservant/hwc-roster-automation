/**
 * 第一百二十三輪批次 EA 組：〔貼上指令〕第一步——由任意文字抽出指令，並核對是否完整。
 *
 * 同工用 Gemini 等 AI 把要做的事寫成固定格式的指令，連同整個 AI 回覆一併貼上：
 *
 *   #指令｜B1｜2030T1｜操作者=某同工｜他的回覆=確定
 *   1｜名單－加入｜姓名=甲乙｜崗位=錄影｜原文=乙可以幫手錄影
 *   #完｜B1｜最後編號 1
 *
 * ⚠️ AI 會漏行、寫錯行數，所以完整性一定由這裏核對；有任何一項不對，整批不可以執行，不可以只做讀得到的行。
 * 這個檔案只處理文字，不讀試算表；內容是否正確由 `ChatCommand.gs` 核對。
 */

/** 指令一行可以有的項目。其他名稱一律當作看不懂，不可以猜。 */
const CHAT_FIELDS = { NAME: '姓名', POST: '崗位', DATE: '日期', WAS: '原本', CONTENT: '內容', SOURCE_TEXT: '原文' };

const CHAT_ACTION = {
  LIST_ADD: '名單－加入', LIST_REMOVE: '名單－移除',
  UNAV_ADD: '不能服侍－加入', UNAV_CANCEL: '不能服侍－取消',
  EXCL_ADD: '暫時不做－加入', EXCL_LIFT: '暫時不做－解除',
  ROLE_ADD: '身分－加入', ROLE_LIFT: '身分－解除',
  PREASSIGN: '預先安排', CHOIR: '詩班獻詩', COMBINED: '合堂主日', WEIGHT: '排表偏好', GENERATE: '生成初稿',
  EDIT: '改職事表',
  CHECK: '檢查我的改動', ADJUST: '請系統幫我調整', ACCEPT: '接受調整', DISCARD: '放棄調整', SAVE: '儲存',
  START_POINT: '用舊版本作起點', RESET: '整季重設', RESTORE: '還原批次',
  SEND_COMMITTEE: '寄給堂委執事', SEND_ALL: '給所有人', SEND_CHANGED: '給變動的人', SEND_PICK: '寄給指定的人', PUBLISH: '發佈公開連結',
  MAKE_PDF: '產生個人PDF', MAKE_PAPER: '產生紙本', DOWNLOAD: '下載職事表', MAIL_PDF: '寄PDF給自己', MAIL_ME: '電郵給我',
  WHO: '查詢這一格可以由誰做', ASK_EDIT: '查詢這個改動可不可以', LIST: '列出資料'
};

/** 這些字眼出現在動作名稱裏，就是想改規則或系統設定。 */
const CHAT_FORBIDDEN_ACTION_WORDS = ['規則', '設定', '權限', '系統', '觸發', '測試模式', '範本', 'config', 'setting', 'rule'];

/**
 * 第一百三十二輪批次 NA 組：會改動輸入資料或職事表內容的動作。AI 要先列出全部改動，得到提交人確定，才可以交給系統。
 * 其他動作不在這裡：查詢和電郵給自己不會改動資料；生成、檢查、調整、接受、儲存是他直接叫 AI 做的一個動作；寄出、還原、重設要四位數字。
 */
const CHAT_ASK_FIRST_ACTIONS = ['LIST_ADD', 'LIST_REMOVE', 'UNAV_ADD', 'UNAV_CANCEL', 'EXCL_ADD', 'EXCL_LIFT', 'ROLE_ADD', 'ROLE_LIFT',
  'PREASSIGN', 'CHOIR', 'COMBINED', 'WEIGHT', 'EDIT'].map(function (k) { return CHAT_ACTION[k]; });
/** 「#指令」一行的項目：AI 照抄提交人看過清單之後的回覆。 */
const CHAT_REPLY_KEY = '他的回覆';

const CHAT_FORBIDDEN_ACTION_TEXT = '指令不可以更改規則或系統設定，請聯絡系統管理員';
const CHAT_UNSUPPORTED_ACTION_TEXT = '這個動作仍未支援，請在幹事介面做';
const CHAT_COPY_AGAIN_TEXT = '請回到 AI 的回覆，由「#指令」複製到「#完」，再貼一次；仍然不對，就請 AI 重新寫一次這一批';

/** 比較用：全形轉半形、去掉零闊度字元及所有空白、英文轉小寫。**純函式。** */
function chatKey_(text) {
  return normalizeIdInput_(text).replace(/\s+/g, '').toLowerCase();
}

/**
 * 教人寫的一句指令：「動作｜姓名=…｜崗位=…」。欄位沒有內容就不寫。只寫動作名稱而欠了必要的欄位，照寫會被拒收。**純函式。**
 * @param {string} action 動作
 * @param {Object.<string, string>} fields {欄位: 內容}，欄位見 `CHAT_FIELDS`
 * @returns {string}
 */
function chatTaughtLine_(action, fields) {
  return '「' + [action].concat(Object.keys(fields).filter(function (k) { return String(fields[k] || '').trim(); })
    .map(function (k) { return k + '=' + String(fields[k]).trim(); })).join('｜') + '」';
}

/** 一行文字：去掉行首行尾的空白、引用記號、粗體及程式碼記號，以及「\#」的反斜線。**純函式。** */
function cleanChatLine_(line) {
  return String(line === null || line === undefined ? '' : line).replace(/[\u200b\u200c\u200d\ufeff]/g, '')
    .replace(/^[\s>*`]+/, '').replace(/[\s*`]+$/, '').replace(/^\\+(?=[#＃])/, '');
}

/**
 * 第一百二十六輪批次 HA 組：拆成一行一行。AI 寫入文件時，有時把全部換行合併成一段，各行之間只隔一個空格，所以不可以只靠換行。
 * 「#指令」「#完」，以及「編號｜已知動作的完整名稱」都是一行的開始；要對到動作名稱，才不會把原文內的「3-10/2」「13 個主日」當作新一行。**純函式。**
 */
function splitChatLines_(text) {
  const names = Object.keys(CHAT_ACTION).map(function (k) { return CHAT_ACTION[k].split('－').join('\\s*[-－—–−‐‑﹣]\\s*'); }).join('|');
  const row = new RegExp('(\\s)([0-9０-９]+\\s*[.、)）]?\\s*[｜|]\\s*(?:' + names + ')\\s*(?=[｜|]|\\s|$))', 'g');
  return String(text || '').replace(/\s(?=\\*[#＃]\s*(?:指令|完)\s*[｜|]\s*[A-Za-z0-9])/g, '\n').replace(CHAT_LOOSE_MARK_SPLIT_RE, '\n').replace(row, '\n$2').split(/[\r\n\u000b\u2028\u2029]+/);
}

/**
 * 第一百三十三輪批次 OA 組：Gemini 寫入 Google 文件時，「# 指令」會變成標題而失去「#」；有時又把標記寫成「職事表指令」。
 * 批次編號和季度（或者最後編號）都寫得齊全，意思就不會弄錯，當作「#指令」「#完」；欠其中一項就不可以猜，照舊不執行。
 */
const CHAT_LOOSE_MARK_SPLIT_RE = /(?<![#＃\\])\s(?=[#＃]*\s*(?:(?:職事表)?指令\s*[｜|]\s*B\d[\w-]*\s*[｜|]\s*\d{4}T[1-4]\b|完\s*[｜|]\s*B\d[\w-]*\s*[｜|]\s*最後編號))/gi;
const CHAT_LOOSE_BATCH_RE = /^B\d[\w-]*$/i;
const CHAT_LOOSE_QUARTER_RE = /^\d{4}T[1-4]$/i;
const CHAT_LOOSE_OPEN_RE = /^#*(?:職事表)?指令$/;
const CHAT_LOOSE_END_RE = /^#*完$/;

/**
 * 這一行是一批的開始、結尾，還是其他。**純函式。**
 * @param {string[]} parts 以「｜」分開的各段
 * @returns {string} 'open'、'end' 或空字串
 */
function readChatMark_(parts) {
  const head = parts[0].replace(/\s+/g, '').replace(/＃/g, '#');
  if (head === '#指令') return 'open';
  if (head === '#完') return 'end';
  if (!CHAT_LOOSE_BATCH_RE.test(normalizeIdInput_(parts[1]))) return '';
  if (CHAT_LOOSE_OPEN_RE.test(head) && CHAT_LOOSE_QUARTER_RE.test(normalizeIdInput_(parts[2]))) return 'open';
  return CHAT_LOOSE_END_RE.test(head) ? 'end' : '';   // 欠最後編號，checkChatBatchEnd_() 會擋住
}

/** 動作名稱：各種橫線一律當作「－」，去掉空白。**純函式。** */
function normalizeChatAction_(text) {
  return String(text || '').replace(/[-－—–−‐‑﹣]/g, '－').replace(/\s+/g, '');
}

/**
 * 一行指令的內容（編號之後的部分）。**純函式。**
 * @param {number} no 編號
 * @param {string[]} parts 以「｜」分開的各段（第一段是動作）
 * @returns {{no: number, action: string, fields: Object.<string, string>, error: string}}
 */
function parseChatRow_(no, parts) {
  const out = { no: no, action: normalizeChatAction_(parts[0]), fields: {}, error: '' };
  const known = Object.keys(CHAT_FIELDS).map(function (k) { return CHAT_FIELDS[k]; });
  let last = '';
  parts.slice(1).forEach(function (part) {
    if (part.trim() === '') return;
    const m = /^\s*([^=＝]+?)\s*[=＝]([\s\S]*)$/.exec(part);
    const name = m ? m[1].replace(/\s+/g, '') : '';
    if (m && known.indexOf(name) !== -1) {
      // 第一百二十六輪批次 HA 組：AI 有時把同一項寫兩次；內容相同當作一次
      if (Object.prototype.hasOwnProperty.call(out.fields, name) && chatKey_(out.fields[name]) !== chatKey_(m[2])) out.error = out.error || '「' + name + '」寫了兩次，而內容不同';
      out.fields[name] = m[2].trim();
      last = name;
      return;
    }
    // 原文是照抄別人的說話，裏面可以有「｜」；其他項目不可以
    if (last === CHAT_FIELDS.SOURCE_TEXT) { out.fields[last] += '｜' + part.trim(); return; }
    out.error = out.error || '看不懂「' + part.trim() + '」這一段';
  });
  return out;
}

/**
 * 「#指令」一行季度之後的部分：操作者，以及提交人的回覆（`CHAT_REPLY_KEY`）。**純函式。**
 * @param {string[]} parts 以「｜」分開的各段
 * @returns {{operator: string, said: string}}
 */
function splitChatHead_(parts) {
  let said = '';
  const rest = parts.filter(function (part) {
    const m = /^\s*([^=＝]+?)\s*[=＝]([\s\S]*)$/.exec(part);
    if (!m || m[1].replace(/\s+/g, '') !== CHAT_REPLY_KEY) return true;
    said = m[2].trim();
    return false;
  });
  const op = /[=＝]([\s\S]*)$/.exec(rest.join('｜'));
  return { operator: op ? op[1].trim() : '', said: said };
}

/** 表示確定的字眼。用戶會用口語回答，所以口語字眼亦要認得。 */
const CHAT_AGREE_RE = /交給系統|全部正確|沒問題|可以|確定|確認|正確|同意|照做|照辦|照加|加入|提交|執行|交啦|冇錯|goahead|confirmed|confirm|correct|right|yeah|yes|yep|sure|okay|ok|係|是|對|啱|岩|好|得|👍|✅|👌|🆗/gu;
/** 確定時常見的陪襯字眼，沒有新的改動。順帶叫系統檢查、調整、儲存等動作，不是改動清單。 */
const CHAT_AGREE_FILLER_RE = /麻煩|謝謝|多謝|唔該晒|唔該|辛苦|幫我|現在|立即|即刻|馬上|清楚|改動|更改|更新|清單|內容|以上|上面|全部|所有|這樣|這些|就這|咁樣|gemini|thankyou|thanks|please|pls|doit|之後|然後|跟住|跟著|順便|做完|完成後|一併|一齊|一起|同埋|檢查|調整|儲存|生成初稿|生成|初稿|製作|系統|職事表|週報|word|pdf|all|it|is|that|go|[先都晒就照按做辦改咁的嘅了啦喇呀啊吧嚕囉喎架㗎哦嗯你我請去並那嗰也埋同和及讓叫幫個份要他她佢們]/gu;

/**
 * 這句說話是不是**只**表示確定。取走表示確定的字眼和陪襯字眼之後，不可以還有其他內容：
 * 「確定」「係，冇問題」「5 項全部正確」「OK 照 B12 做」是；「司琴改為某人」「確定，另外 8 月 6 日改為乙」「不對」不是。
 * 寧可多問一次，亦不可以把更正當作確定。**純函式。**
 * @param {string} text 提交人的原話
 * @returns {boolean}
 */
function isChatAgreement_(text) {
  const t = normalizeIdInput_(text).toLowerCase().replace(/\bb\d+(?:t\d+)?(?:-\d+)*/g, '')
    .replace(/(?:這|第)?\s*(?:\d+|[一二兩三四五六七八九十]+)\s*(?:項|個|行|樣|格)/g, '').replace(/[?？]/g, '嗎')
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}]/gu, '')
    .replace(/(?:完全)?(?:沒有|沒|冇|無)(?:甚麼|什麼|乜嘢|乜)?(?:問題|錯誤|錯|其他|補充)(?:了|喇|啦)?|無誤|(?:不用|不需要|唔使|唔駛)(?:再)?(?:改|問)(?:了|喇|啦)?/g, '好');
  if (t === '' || t.length > 40) return false;
  let left = t.replace(CHAT_AGREE_RE, '');
  if (left === t) return false;
  // 「確定取消」：清單本身是取消；單單「取消」不是確定
  if (/確定|確認/.test(t)) left = left.replace(/取消/g, '');
  return left.replace(CHAT_AGREE_FILLER_RE, '') === '';
}

/**
 * 這一批由 AI 直接交來（沒有人在幹事介面看過），而系統看不到提交人確定過 ⇒ 不可以執行的原因；空字串＝可以。**純函式。**
 * @param {{said: string, rows: Object[]}} batch 批次
 * @returns {string}
 */
function chatAskFirstProblem_(batch) {
  const n = batch.rows.filter(function (r) { return CHAT_ASK_FIRST_ACTIONS.indexOf(r.action) !== -1; }).length;
  if (n === 0 || isChatAgreement_(batch.said)) return '';
  return batch.said ? '你的回覆「' + chatOneLine_(batch.said).slice(0, 30) + '」不是表示確定，所以這 ' + n + ' 項改動沒有執行'
    : '系統看不到你確定過這 ' + n + ' 項改動，所以沒有執行';
}

/**
 * 由任意文字抽出全部指令批次，並核對每一批是否完整。**純函式。**
 * @param {string} text 使用者貼上的文字
 * @returns {{id: string, quarterId: string, operator: string, rows: Object[], error: string}[]}
 *   error 有字 ⇒ 整批不可以執行；unfinished＝欠「#完」（檔案可能仍在寫入）
 */
function extractChatBatches_(text) {
  const batches = [];
  let open = null;
  const close = function (error) {
    if (open && error && !open.error) open.error = error;
    if (open && error) open.unfinished = true;
    open = null;
  };
  const start = function (id) {
    const b = { id: id, quarterId: '', operator: '', said: '', rows: [], error: '' };
    batches.push(b);
    return b;
  };
  splitChatLines_(text).forEach(function (raw) {
    const line = cleanChatLine_(raw);
    if (line === '') return;
    const parts = line.split(/[｜|]/);
    const mark = readChatMark_(parts);
    if (mark === 'open') {
      close('欠「#完」這一行，可能未複製完整');
      open = start(normalizeIdInput_(parts[1]).toUpperCase());
      open.quarterId = normalizeIdInput_(parts[2]).toUpperCase();
      const head3 = splitChatHead_(parts.slice(3));
      open.operator = head3.operator;
      open.said = head3.said;
      if (!open.id) open.error = '「#指令」這一行沒有批次編號';
      else if (!open.quarterId) open.error = '「#指令」這一行沒有季度';
      return;
    }
    if (mark === 'end') {
      const id = normalizeIdInput_(parts[1]).toUpperCase();
      if (!open) { start(id).error = '欠「#指令」這一行，可能未複製完整'; return; }
      if (!open.error) open.error = checkChatBatchEnd_(open, id, normalizeIdInput_(parts.slice(2).join(' ')));
      close('');
      return;
    }
    if (!open) return;   // 指令以外的文字不理會
    const no = /^\s*(\d+)\s*[.、)]?\s*$/.exec(normalizeIdInput_(parts[0]));
    if (!no || parts.length < 2) {
      if (!open.error) open.error = '中間有一行看不懂：「' + line.slice(0, 40) + '」';
      return;
    }
    open.rows.push(Object.assign(parseChatRow_(Number(no[1]), parts.slice(1)), { raw: line }));
  });
  close('欠「#完」這一行，可能未複製完整');

  const seen = {};
  batches.forEach(function (b) {
    if (b.error || !b.id) return;
    if (seen[b.id]) b.error = '批次編號 ' + b.id + ' 在貼上的文字中出現多過一次，只處理第一次';
    seen[b.id] = true;
  });
  return batches;
}

/**
 * 「#完」這一行和前面的行是否吻合。**純函式。**
 * @param {Object} batch 批次
 * @param {string} endId 「#完」寫的批次編號
 * @param {string} endText 「最後編號 4」（已轉半形）
 * @returns {string} 不對的地方；空字串＝完整
 */
function checkChatBatchEnd_(batch, endId, endText) {
  if (endId !== batch.id) {
    return '批次編號前後不同：「#指令」是 ' + batch.id + '，「#完」是 ' + (endId || '（沒有寫）');
  }
  const m = /最後編號\D*(\d+)/.exec(endText);
  if (!m) return '「#完」這一行沒有寫最後編號';
  const last = Number(m[1]);
  const count = {};
  let max = last;
  batch.rows.forEach(function (r) { count[r.no] = (count[r.no] || 0) + 1; max = Math.max(max, r.no); });
  const missing = [];
  for (let n = 1; n <= Math.min(max, 500); n++) if (!count[n]) missing.push(n);
  if (missing.length > 0) return '欠第 ' + missing.join('、') + ' 行';
  const twice = Object.keys(count).filter(function (n) { return count[n] > 1 || Number(n) === 0; });
  if (twice.length > 0) return '編號 ' + twice.join('、') + ' 重複或不正確';
  if (last !== batch.rows.length) return '最後編號寫 ' + last + '，但實際有 ' + batch.rows.length + ' 行';
  if (last === 0) return '這一批沒有任何指令';
  batch.rows.sort(function (a, b) { return a.no - b.no; });
  return '';
}

/**
 * 日期項目。只收 yyyy-MM-dd，不猜其他寫法。**純函式。**
 * @param {string} text 「2030-02-03」「2030-02-03至2030-02-10」「2030-02-03起」，幾段用「、」分開
 * @param {string} timezone 時區
 * @returns {{error: string, spans: {from: string, to: string, open: boolean, single: boolean}[]}}
 *   open＝寫了「起」（沒有結束日）；single＝只寫了一日
 */
function parseChatDates_(text, timezone) {
  const spans = [];
  let error = '';
  const day = function (s) {
    const p = parseOfficerDateInput_(s.trim(), timezone);
    const real = p.ok && new Date(p.dateStr + 'T00:00:00Z');
    if (!real || isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== p.dateStr) {
      error = error || '日期「' + s.trim() + '」看不懂，要寫成 2030-02-03 這種格式';
      return '';
    }
    return p.dateStr;
  };
  normalizeIdInput_(text).split(/[、,;；]/).forEach(function (piece) {
    if (piece.trim() === '') return;
    const ends = piece.split(/至|到|~/);
    if (ends.length > 2) { error = error || '日期「' + piece.trim() + '」看不懂'; return; }
    const open = ends.length === 1 && /起$/.test(ends[0].trim());
    const from = day(ends[0].trim().replace(/起$/, ''));
    const to = ends.length === 2 ? day(ends[1]) : (open ? '' : from);
    if (error) return;
    if (to && from > to) { error = '日期「' + piece.trim() + '」的開始比結束遲'; return; }
    spans.push({ from: from, to: to, open: open, single: ends.length === 1 && !open });
  });
  return { error: error, spans: error ? [] : spans };
}

/**
 * 第一百二十四輪批次 FB 組：〔貼上指令〕第 2 步——檢查、調整、接受、放棄、儲存、用舊版本作起點、整季重設。
 *
 * ── 全部呼叫介面現有的流程 ─────────────────────────────────────────
 *   這裏只負責核對可不可以做，和把結果寫成文字；計算和寫入全部是按鈕用的同一支函式。
 *
 * ── 次序 ──────────────────────────────────────────────────────────
 *   資料和「改職事表」先執行，之後才逐行執行這些動作，所以它們要寫在最後。
 *   紙本及下載（`ChatDeliver.gs`）排在全部動作之後，寫在哪裏都可以。
 *   會建立新一版的動作（儲存、接受調整），前面有任何一行不合格或有矛盾就不執行。
 *
 * ── 兩步確認 ──────────────────────────────────────────────────────
 *   會清除資料、寄出或發佈的動作，第一次只回覆影響和 4 位確認碼；第二次寫「內容=確認碼 1234」才執行。
 *   確認碼 30 分鐘後失效；期間資料有任何改變，亦失效。
 */

const CHAT_CONFIRM_SECONDS = 30 * 60;
const CHAT_CONFIRM_CACHE_PREFIX = 'chat_confirm_';
/** 教人接受全部建議時的寫法。只寫「接受調整」會不合格（沒有寫明接受哪些格），所以一定要連內容。 */
const CHAT_ACCEPT_ALL_TEXT = '「接受調整｜內容=全部」';
/** 檢查過改動，全部沒有問題。結果電郵的「下一步」亦由這一句分辨。 */
const CHAT_CHECK_CLEAR_TEXT = '全部沒有問題，可以儲存';

/** 第 2 步的動作（資料及「改職事表」之後執行）。 */
function chatFlowActions_() {
  const A = CHAT_ACTION;
  return [A.CHECK, A.ADJUST, A.ACCEPT, A.SAVE].concat(chatTwoStepActions_(), chatDeliveryActions_());
}

/** 要兩步確認的動作。 */
function chatTwoStepActions_() {
  const A = CHAT_ACTION;
  return [A.DISCARD, A.START_POINT, A.RESET, A.RESTORE, A.PUBLISH].concat(Object.keys(chatSendModes_()));
}

/** 這一行是不是輸入資料或改職事表（其餘是生成初稿、第 2 步的動作及查詢）。**純函式。** */
function isChatDataRow_(row) {
  return row.action !== CHAT_ACTION.GENERATE && chatFlowActions_().indexOf(row.action) === -1 && !isChatQueryRow_(row);
}

/** 逐行資料的小工具：「2 月 10 日「主席」」，有多個位置就加第幾位。**純函式。** */
function chatFlowCellName_(c) {
  return sameDayHumanDate_(c.serviceDate) + '「' + c.postNameTC + '」' + (Number(c.slotIndex) > 1 ? '第 ' + c.slotIndex + ' 位' : '');
}

/** 多行文字合成一行。**純函式。** */
function chatOneLine_(text) { return String(text || '').replace(/\s*\n\s*/g, ' ').trim(); }

// ─────────────────────────────────────────────────────────────────────
// 解讀
// ─────────────────────────────────────────────────────────────────────

/** 一行第 2 步的動作 → 內容寫了甚麼。**純函式。** */
function resolveChatFlowRow_(state, out, bad) {
  const A = CHAT_ACTION;
  const content = String(out.fields[CHAT_FIELDS.CONTENT] || '').trim();
  if (state.versionNo < 0 && [A.RESET, A.RESTORE, A.MAIL_ME].indexOf(out.action) === -1) return bad('這一季未有職事表，要先生成初稿');
  if (chatTwoStepActions_().indexOf(out.action) !== -1) return resolveChatTwoStep_(state, out, content, bad);
  if (chatDeliveryActions_().indexOf(out.action) !== -1) return resolveChatDelivery_(state, out, content, bad);
  if (out.action === A.ACCEPT) return resolveChatAccept_(state, out, content, bad);
  if (out.action === A.ADJUST) return resolveChatAdjust_(state, out, content, bad);
  if (content) return bad(chatNoContentText_(out.action));
  return out;
}

function chatNoContentText_(action) {
  return '「' + action + '」不用寫內容；違反「' + CHAT_RULE_LEVEL_TEXT.HARD + '」的規則不可以經指令放行，' + CHAT_USE_UI_FOR_RULE_TEXT;
}

/** 這些寫法等於整季，不是限制範圍。 */
const CHAT_WHOLE_QUARTER_RE = /(全部|所有|全季|整季|整個季度|整份|每一?個|每一?格)的?(主日|日期|崗位|職事表|職事|季度|人|格)?/g;
/** 內容有這些字眼 ⇒ 看來是指定日期、範圍，或者有額外要求。 */
const CHAT_ADJUST_LIMIT_RE = /\d|第[一二三四五六七八九十]|[一二三四五六七八九十]+(月|日|號|週|周|個|格|位)|月|週|周|星期|禮拜|主日|日期|只|僅|淨是|單是|除了|除去|以外|之外|不要|不用|不可|不能|不得|不好|不改|不動|不想|勿|別|避免|保留|保持|維持|優先|指定|限|某|上半|下半|前半|後半|only|except|week|month|sunday|keep|without/i;

/**
 * 第一百三十輪批次 LC 組：請系統幫我調整——永遠是整季。無關重要的內容略去，並在結果註明；看來是限制範圍的不可以靜靜略去。**純函式。**
 */
function resolveChatAdjust_(state, out, content, bad) {
  const F = CHAT_FIELDS;
  const whole = function (text) { return chatKey_(text).replace(CHAT_WHOLE_QUARTER_RE, '') === ''; };
  if (/放行|照樣|強行|強制|無視|不理|忽略|略過/.test(content)) return bad(chatNoContentText_(out.action));
  // 只寫這一季的名稱（2099T1、2099 年第 1 季、第一季）不是限制；寫另一季就是
  const n = Number(state.quarterId.slice(5));
  const thisQuarter = new RegExp('(' + state.quarterId.slice(0, 4) + '\\s*年?\\s*)?(T\\s*' + n + '(?!\\d)|第\\s*(' + n + '|' + '一二三四'.charAt(n - 1) + ')\\s*季度?)', 'gi');
  const plain = normalizeIdInput_(content).replace(thisQuarter, '').replace(CHAT_WHOLE_QUARTER_RE, '');
  const names = state.people.reduce(function (all, p) { return all.concat(p.nameTC, p.nameEN, p.aliases); }, []).concat(state.posts.map(function (p) { return p.postNameTC; })).filter(Boolean);
  const written = function (k) { return String(out.fields[k] || '').trim(); };
  const limits = [F.NAME, F.POST, F.DATE, F.WAS].filter(function (k) { return written(k) && !whole(written(k)); })
    .map(function (k) { return k + '=' + written(k); });
  if (CHAT_ADJUST_LIMIT_RE.test(plain) || names.some(function (n) { return findChatNameSpans_(plain.toLowerCase(), n).length > 0; })) limits.push(F.CONTENT + '=' + content);
  if (limits.length > 0) {
    return bad('寫了「' + limits.join('｜') + '」，看來是要限制範圍；這個動作一定是調整整季，不支援指定日期、崗位、姓名或其他條件。要調整整季，就只寫「' + out.action + '」；只想改某幾格，就用「'
      + CHAT_ACTION.EDIT + '」，每格寫一行，連姓名、崗位和日期');
  }
  if (content) out.ignored = '內容「' + clipChatSource_(content) + '」沒有使用：這個動作不用寫內容，系統照常調整整季';
  return out;
}

function resolveChatTwoStep_(state, out, content, bad) {
  const key = chatKey_(content);
  const to = chatSendModes_()[out.action] ? String(out.fields[CHAT_FIELDS.NAME] || '').trim() : '';
  out.confirmCode = '';
  if (key.indexOf('確認碼') !== -1) {
    const m = /^確認碼\D*(\d{4})$/.exec(key);
    if (!m) return bad('看不懂「' + content + '」；要寫成「內容=確認碼 1234」');
    if (to) return bad('寫確認碼的一次不用再寫姓名；收件人以取得確認碼時的為準');
    out.confirmCode = m[1];
    return out;
  }
  if (out.action === CHAT_ACTION.START_POINT) {
    const v = /^第?(\d+)版?$/.exec(key);
    if (!v) return bad('沒有寫明用哪一版；要寫成「內容=第 2 版」');
    out.param = Number(v[1]);
    return out;
  }
  if (out.action === CHAT_ACTION.RESTORE) {
    out.param = normalizeIdInput_(content).replace(/^批次\s*/, '').toUpperCase();
    if (!out.param) return bad('沒有寫明還原哪一批；要寫成「內容=B5」');
    if (!state.executed[out.param]) return bad('這一季沒有執行過批次 ' + out.param + '；用過的批次編號：' + (Object.keys(state.executed).join('、') || '（沒有）'));
    return out;
  }
  if (content) return bad('看不懂「' + content + '」；「' + out.action + '」第一次不用寫內容，第二次要寫「內容=確認碼 1234」');
  if (chatSendModes_()[out.action]) {
    const who = readChatSendNames_(out.action, to);
    if (who.error) return bad(who.error);
    out.param = who.names;
  }
  return out;
}

/** 接受調整：「全部」，或者逐格寫「2030-02-10 主席、2030-02-17 司事 2」。**純函式。** */
function resolveChatAccept_(state, out, content, bad) {
  out.acceptAll = ['全部', '全部接受', '接受全部'].indexOf(chatKey_(content)) !== -1;
  out.accept = [];
  if (out.acceptAll) return out;
  if (!content) return bad('沒有寫明接受哪些格；要寫「內容=全部」，或者逐格寫「內容=2030-02-10 主席、2030-02-17 讀經」');
  let error = '';
  normalizeIdInput_(content).split(/[、,;；]/).filter(function (x) { return x.trim() !== ''; }).forEach(function (piece) {
    const m = /^\s*(\d{4}-\d{1,2}-\d{1,2})\s*(.+?)\s*$/.exec(piece);
    if (!m) { error = error || '看不懂「' + piece.trim() + '」；每一格都要寫主日和崗位，例如「2030-02-10 主席」'; return; }
    const sunday = resolveChatSundays_(state, m[1]);
    const slot = /^(.*?)\s*第?\s*(\d)\s*位?$/.exec(m[2]);
    const whole = resolveChatPosts_(state, m[2], state.posts);
    const post = whole.error && slot ? resolveChatPosts_(state, slot[1], state.posts) : whole;
    if (sunday.error || post.error) { error = error || sunday.error || post.error; return; }
    if (post.all || post.postIds.length !== 1) { error = error || '接受調整要逐格寫崗位'; return; }
    out.accept.push({ serviceDate: sunday.dates[0], postId: post.postIds[0], slotIndex: whole.error ? Number(slot[2]) : 0 });
  });
  return error ? bad(error) : out;
}

// ─────────────────────────────────────────────────────────────────────
// 核對
// ─────────────────────────────────────────────────────────────────────

/**
 * 核對第 2 步的動作（資料及改職事表已經核對完）。會就地寫入 status、reason、lines。**只讀。**
 * @param {Object} state 現有資料
 * @param {Object[]} rows 全部行
 * @param {{payload: Object, after: Object}} done `evaluateChatRows_()` 的結果
 * @param {Object[]} batches 全部批次（有批次讀不完整時，不可以儲存）
 * @param {number} total 貼上的文字一共有多少行指令
 */
function planChatFlow_(state, rows, done, batches, total) {
  const A = CHAT_ACTION;
  const isDelivery = function (r) { return chatDeliveryActions_().indexOf(r.action) !== -1; };
  // 紙本及下載最後才核對：要知道同一批的儲存會不會執行
  [false, true].forEach(function (delivery) { rows.forEach(function (r, i) {
    if (r.status || chatFlowActions_().indexOf(r.action) === -1 || isDelivery(r) !== delivery) return;
    const say = function (status, reason, lines) { r.status = status; r.reason = reason; r.lines = lines || []; };
    const bad = function (reason, lines) { say(CHAT_STATUS.BAD, reason, lines); };
    if (delivery) { planChatDelivery_(state, r, rows, say, bad); return; }
    const before = rows.slice(0, i);
    const ready = function (action) { return before.some(function (x) { return x.action === action && x.status === CHAT_STATUS.READY; }); };
    if (chatTwoStepActions_().indexOf(r.action) !== -1) {
      if (total > 1) { bad('「' + r.action + '」要自己一批、分開貼上'); return; }
      planChatTwoStep_(state, r, say, bad);
      return;
    }
    const late = rows.slice(i + 1).filter(isChatDataRow_);
    if (late.length > 0) { bad('資料和「' + A.EDIT + '」要寫在「' + r.action + '」之前（' + late.map(function (x) { return chatRowRef_(r, x); }).join('、') + '寫在後面）'); return; }
    if (r.action === A.CHECK) { say(CHAT_STATUS.READY, '檢查職事表的改動（只供查看，不會改動任何資料）'); return; }
    if (r.action === A.ADJUST) {
      const pending = describePendingAutoConfirm_(countPendingSubmissionsForQuarterSafe_(state.quarterId));
      say(CHAT_STATUS.READY, '產生建議版本；正式職事表不會改動，要再寫' + CHAT_ACCEPT_ALL_TEXT + '才會採用' + (r.ignored ? '。' + r.ignored : '') + (pending ? '。提示：' + pending : ''));
      return;
    }
    const broken = before.filter(function (x) { return x.status === CHAT_STATUS.BAD || x.status === CHAT_STATUS.CONFLICT; });
    if (broken.length > 0 || batches.some(function (b) { return b.error; })) {
      bad('前面有指令不合格或有矛盾' + (broken.length ? '（' + broken.map(function (x) { return chatRowRef_(r, x); }).join('、') + '）' : '')
        + '，所以不會' + (r.action === A.SAVE ? '儲存' : '接受調整') + '；請先改正');
      return;
    }
    if (r.action === A.ACCEPT) { planChatAccept_(state, r, done, ready, say, bad); return; }
    if (ready(A.ADJUST)) { bad('同一批有「' + A.ADJUST + '」；要先看過建議，再寫' + CHAT_ACCEPT_ALL_TEXT + '或「' + A.DISCARD + '」'); return; }
    if (ready(A.ACCEPT)) {
      r.sameAs = before.filter(function (x) { return x.action === A.ACCEPT && x.status === CHAT_STATUS.READY; })[0].key;
      say(CHAT_STATUS.SAME, '接受調整已經會儲存成新一版，不用再儲存');
      return;
    }
    const texts = {};
    done.payload.roster.cells.forEach(function (c) { texts[c.key] = c.text; });
    const check = checkChatBeforeSave_(state, done, texts);
    if (check.problems.length > 0) { bad('不可以儲存：' + check.text, check.problems); return; }
    say(CHAT_STATUS.READY, '把職事表現時的改動儲存成新一版（現時是第 ' + state.versionNo + ' 版）' + (check.blanks > 0 ? '。提示：仍有 ' + check.blanks + ' 格未有人' : '')
      + (findChatSuggestionSheet_(state.quarterId, state.versionNo) ? '。提示：現時有一張建議表未處理，儲存的是正式職事表，不包括建議' : ''));
  }); });
}

/**
 * 儲存或接受之前：有沒有違反「一定遵守」而未放行的格、名單上找不到而未決定的名字。
 * 決定（保留我的安排、臨時幫手、已放行）沿用介面的紀錄，用〔檢查我的改動〕同一支函式。**只讀。**
 * @param {Object} texts 要換上的格（`日期|崗位|第幾位` → 文字）
 * @returns {{problems: string[], text: string, blanks: number}}
 */
function checkChatBeforeSave_(state, done, texts) {
  const st = chatRosterStateOf_(chatRosterContext_(state, done.payload, done.after), texts);
  const items = buildCheckDecisionItems_(state.quarterId, state.versionNo, st.context,
    { unresolved: st.resolved.unresolved, violations: st.violations });
  const names = items.names.filter(function (n) { return !n.checked; });
  const rules = items.rules.filter(function (v) { return v.mustFollow && !v.checked && !v.released; });
  const text = (rules.length ? '有 ' + rules.length + ' 格違反「' + CHAT_RULE_LEVEL_TEXT.HARD + '」的規則' : '') + (rules.length && names.length ? '，' : '')
    + (names.length ? '有 ' + names.length + ' 個名字在名單上找不到' : '');
  return { text: text ? text + '；' + CHAT_USE_UI_FOR_RULE_TEXT : '', blanks: listGenuineBlankCells_(st.resolved.state, st.context).length,
    problems: rules.map(chatRuleLine_).concat(names.map(chatUnknownNameLine_)) };
}

/** 一項違反（〔檢查我的改動〕的決定項目）寫成一行。**純函式。** */
function chatRuleLine_(v) {
  return (v.mustFollow ? CHAT_RULE_LEVEL_TEXT.HARD : CHAT_RULE_LEVEL_TEXT.SEMI_HARD) + '｜' + chatFlowCellName_(v) + v.personName + '：'
    + chatOneLine_(v.reason || RULE_REASON_UNKNOWN_TEXT).replace(/。$/, '')
    + '｜' + (v.released ? '已放行' : (v.checked ? '已選擇保留' : '未處理'));
}

function chatUnknownNameLine_(n) {
  return '名單上找不到的名字｜' + chatFlowCellName_(n) + '「' + (n.text || n.cellText || '') + '」｜' + (n.checked ? '這一季臨時幫手' : '未處理');
}

/** 建議表；沒有 ⇒ null。 */
function findChatSuggestionSheet_(quarterId, versionNo) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(buildSuggestionSheetName_(quarterId, versionNo)) || null;
}

/**
 * 建議對照：同工改過的，和系統建議改動的每一格。沒有建議表 ⇒ null。**只讀。**
 * @param {Object} context `buildFineTuneContext_()` 的結果
 * @returns {?Object[]} {key, serviceDate, postId, postNameTC, slotIndex, was, now, to, system}；system＝建議和現時不同
 */
function readChatSuggestionCells_(context) {
  if (!findChatSuggestionSheet_(context.quarterId, context.versionNo)) return null;
  const to = readGridTextFromSheet_(buildSuggestionSheetName_(context.quarterId, context.versionNo), context.timezone);
  const was = {};
  readVersionAssignmentsForGrid_(context.quarterId, context.versionNo).forEach(function (a) {
    was[cellKey_(a.serviceDate, a.postId, a.slotIndex)] = renderExpectedGridText_(a, a.postId, a.serviceDate, context.gridRender);
  });
  const order = {};
  context.posts.forEach(function (p, i) { order[p.postId] = { at: i, name: p.postNameTC }; });
  const now = context.gridValues;
  return Object.keys(to).filter(function (k) { return now[k] !== undefined && (to[k] !== now[k] || now[k] !== String(was[k] || '').trim()); })
    .map(function (k) {
      const p = k.split('|');
      return { key: k, serviceDate: p[0], postId: p[1], postNameTC: (order[p[1]] || {}).name || p[1], slotIndex: Number(p[2]),
        was: String(was[k] || '').trim(), now: now[k], to: to[k], system: to[k] !== now[k] };
    }).sort(function (a, b) {
      if (a.serviceDate !== b.serviceDate) return a.serviceDate < b.serviceDate ? -1 : 1;
      return (order[a.postId] || {}).at - (order[b.postId] || {}).at || a.slotIndex - b.slotIndex;
    });
}

/** 建議對照的一行。**純函式。** */
function chatSuggestionLine_(context, c, reason) {
  const show = function (text) { return !text || isChatEmptyCellText_(text, context.gridRender.labels) ? '（未填）' : text; };
  return (c.system ? '系統建議' : '你改過的') + '｜' + chatFlowCellName_(c) + '｜原本=' + show(c.was) + '｜現時=' + show(c.now)
    + '｜系統建議=' + (c.system ? show(c.to) : '不變') + (reason ? '｜' + chatOneLine_(reason) : '');
}

/** 接受調整：全部，或者只接受列出的格。 */
function planChatAccept_(state, r, done, ready, say, bad) {
  const A = CHAT_ACTION;
  if (ready(A.ADJUST)) { bad('同一批有「' + A.ADJUST + '」；要先看過建議，再分開一批接受'); return; }
  if (done.payload.roster.cells.length > 0) { bad('同一批有「' + A.EDIT + '」，建議表不包括那些改動；請先執行改動，再請系統調整一次'); return; }
  const context = chatRosterContext_(state, done.payload, done.after);
  const cells = readChatSuggestionCells_(context);
  if (!cells) { bad('現時沒有建議表；要先寫「' + A.ADJUST + '」'); return; }
  const system = cells.filter(function (c) { return c.system; });
  const list = function (x) { return x.map(chatFlowCellName_).join('、') || '（沒有）'; };
  const hit = function (want, c) { return want.serviceDate === c.serviceDate && want.postId === c.postId && (!want.slotIndex || want.slotIndex === c.slotIndex); };
  const wrong = r.accept.filter(function (w) { return !system.some(function (c) { return hit(w, c); }); });
  if (wrong.length > 0) {
    bad(wrong.map(function (w) { return chatCellName_(state, w.serviceDate, w.postId); }).join('、') + '沒有系統建議的改動；有建議的格：' + list(system));
    return;
  }
  const taken = system.filter(function (c) { return r.acceptAll || r.accept.some(function (w) { return hit(w, c); }); });
  const left = system.filter(function (c) { return taken.indexOf(c) === -1; });
  const texts = readGridTextFromSheet_(buildSuggestionSheetName_(state.quarterId, state.versionNo), state.timezone);
  left.forEach(function (c) { texts[c.key] = c.now; });
  const check = checkChatBeforeSave_(state, done, texts);
  if (check.problems.length > 0) { bad('不可以接受：接受之後' + check.text, check.problems); return; }
  r.acceptCells = { taken: taken.length, left: left.map(function (c) { return { key: c.key, text: c.now }; }) };
  say(CHAT_STATUS.READY, '接受系統建議的 ' + taken.length + ' 格，儲存成新一版' + (left.length ? '；其餘 ' + left.length + ' 格不接受，保留現時的安排（' + list(left) + '）' : ''),
    cells.map(function (c) { return chatSuggestionLine_(context, c, left.indexOf(c) !== -1 ? '不接受' : ''); }));
}

// ─────────────────────────────────────────────────────────────────────
// 兩步確認
// ─────────────────────────────────────────────────────────────────────

/** 兩步動作的影響。回傳 {bad} 不可以做；{same} 沒有東西要做；否則 {what, lines}，另可以有 secret（只用來計算確認碼的摘要）、data（執行時要用）。**只讀。** */
function describeChatImpact_(state, action, param) {
  const A = CHAT_ACTION;
  if (action === A.DISCARD) return describeChatDiscard_(state);
  if (action === A.START_POINT) return describeChatStartPoint_(state, param);
  if (action === A.RESTORE) return describeChatRestore_(state, param);
  if (action === A.PUBLISH) return describeChatPublish_(state);
  if (chatSendModes_()[action]) return withSheetReadMemoKept_(function () { return describeChatSend_(state, action, param); });
  return describeChatReset_(state);
}

function describeChatDiscard_(state) {
  const context = chatPlainContext_(state);
  const cells = readChatSuggestionCells_(context);
  if (!cells) return { same: '現時沒有建議表' };
  const system = cells.filter(function (c) { return c.system; });
  return { what: '刪除建議表，放棄系統建議的 ' + system.length + ' 格；正式職事表不會改動',
    lines: system.map(function (c) { return chatSuggestionLine_(context, c, '會放棄'); }) };
}

/** 最新一版的 context，不加同一批的改動。 */
function chatPlainContext_(state) {
  if (!state.rosterContext) state.rosterContext = buildFineTuneContext_(state.quarterId, state.versionNo);
  return state.rosterContext;
}

function describeChatStartPoint_(state, target) {
  if (target === state.versionNo) return { bad: '第 ' + target + ' 版就是最新一版' };
  const choices = listQuarterVersionChoices_(state.quarterId, state.timezone).map(function (v) { return v.versionNo; });
  if (choices.indexOf(target) === -1) return { bad: '這一季沒有第 ' + target + ' 版；現有第 ' + choices.join('、') + ' 版' };
  const context = chatPlainContext_(state);
  const names = {};
  context.posts.forEach(function (p) { names[p.postId] = p.postNameTC; });
  const show = function (text) { return !text || isChatEmptyCellText_(text, context.gridRender.labels) ? '（未填）' : text; };
  const changed = readVersionAssignmentsForGrid_(state.quarterId, target).map(function (a) {
    return { serviceDate: a.serviceDate, postNameTC: names[a.postId] || a.postId, slotIndex: a.slotIndex,
      now: context.gridValues[cellKey_(a.serviceDate, a.postId, a.slotIndex)],
      to: renderExpectedGridText_(a, a.postId, a.serviceDate, context.gridRender) };
  }).filter(function (c) { return c.now !== undefined && c.now !== String(c.to).trim(); });
  const mine = resolveAuthoritativeState_(context, STATE_SOURCE.GRID_OVERLAY, 'describeChatStartPoint_').changes;
  const rows = buildMyChangeRows_(context, mine, []).cells;
  return { what: '把第 ' + target + ' 版的內容寫入現時的職事表（改動 ' + changed.length + ' 格）'
      + (rows.length ? '；未儲存的 ' + rows.length + ' 格改動會被蓋過' : '') + '。各個版本的紀錄不會改動，按儲存才成為新一版',
    lines: rows.map(function (c) { return '未儲存的改動，會被蓋過｜' + chatFlowCellName_(c) + '｜' + c.fromName + ' → ' + c.toName; })
      .concat(changed.map(function (c) { return '會改動｜' + chatFlowCellName_(c) + '｜' + show(c.now) + ' → ' + show(c.to); })) };
}

/** 整季重設清單的工作表名 → 指令回覆用的寫法。 */
const CHAT_RESET_NAMES = [['RosterVersions 登記列', '版本'], ['對應的 grid 工作表', '職事表工作表'], ['RosterAssignments', '職事表內容'], ['SendLog', '寄出紀錄'], ['Requests', '修改申報'],
  ['Unavailable（只限 Source=REQUEST）', '由修改申報加入的不能服侍日期'], ['FineTuneProposals（主表）', '微調建議'], ['FineTuneProposals_Archive（封存表）', '已封存的微調建議'], ['RosterPDF', '職事表 PDF'],
  ['逐格決定（CellDecisions：臨時幫手、保留我的安排）', '逐格決定（臨時幫手、保留我的安排）']];

/** 「將會清理」的一行 → 給 AI 和同工看的一行；其實會保留、數目是 0、只供系統使用的 ⇒ 空字串。**純函式。** */
function describeChatResetLine_(line) {
  let text = String(line).trim();
  if (/：(保留|不刪除)/.test(text) || /：(0 |無$)/.test(text) || text.indexOf('Quarters.Stage') === 0) return '';
  CHAT_RESET_NAMES.forEach(function (n) { if (text.indexOf(n[0] + '：') === 0) text = n[1] + text.slice(n[0].length); });
  return text.replace(/（v\d+(、v\d+)*）/, function (m) { return m.replace(/v(\d+)/g, '第 $1 版'); }).replace('；AuditLog 紀錄保留', '');
}

function describeChatReset_(state) {
  const p = quarterResetPlanView_(state.quarterId);
  if (p.blocked) return { bad: p.blockedReason };
  if (p.nothingToDo) return { same: '這一季沒有東西需要重設' };
  // 只取「將會清理」一段；「會保留」只取總數——逐項明細有不能服侍的原因，不可以交給 AI
  const from = p.lines.indexOf('將會清理：');
  const rest = p.lines.slice(from + 1);
  const end = rest.indexOf('');
  const clears = rest.slice(0, end === -1 ? rest.length : end).map(describeChatResetLine_).filter(Boolean);
  // 等候確認期間寄出的結果通知會令「寄出紀錄」多一行；核對確認碼時不計這幾行，否則一寄通知就失效
  const C = COLUMNS.SEND_LOG;
  const sent = readSheet_(SHEETS.SEND_LOG).filter(function (r) {
    return String(r[C.QUARTER_ID] || '').trim() === state.quarterId && String(r[C.STAGE] || '').trim() !== MAIL_STAGES.RESULT;
  }).length;
  return { hashLines: clears.filter(function (l) { return l.indexOf('寄出紀錄：') !== 0; }).concat(p.keptLines, ['寄出紀錄：' + sent]),
    what: '整季重設：清除這一季全部版本，回到未生成初稿' + (p.officialSentWarning ? '。注意：' + p.officialSentWarning : ''),
    lines: clears.map(function (l) { return '會清除｜' + l; })
      .concat(p.keptLines.filter(function (l) { return !/^[\s　]/.test(l); }).map(function (l) { return '會保留｜' + l; })) };
}

/** 核對兩步動作：沒有確認碼 ⇒ 第一步；有 ⇒ 核對確認碼。 */
function planChatTwoStep_(state, r, say, bad) {
  let pending = null;
  if (r.confirmCode) {
    pending = readChatConfirm_(state.quarterId, r.action);
    const again = '；請由第一步再做一次，取得新的確認碼';
    if (!pending) { bad('沒有等候確認的「' + r.action + '」，或者確認碼已經過了 30 分鐘' + again); return; }
    if (pending.code !== r.confirmCode) { bad('確認碼不對' + again); return; }
    r.param = pending.param;
  }
  const impact = describeChatImpact_(state, r.action, r.param);
  if (impact.bad) { bad(impact.bad, impact.lines); return; }
  if (impact.same) { say(CHAT_STATUS.SAME, impact.same, impact.lines); return; }
  r.jobData = impact.data;
  r.what = impact.what;
  r.dataHash = chatDataHash_(state, impact);
  if (pending && pending.dataHash !== r.dataHash) { bad('取得確認碼之後，資料有改變，確認碼已經失效；請由第一步再做一次'); return; }
  say(CHAT_STATUS.READY, pending ? '確認碼正確。執行之後會' + impact.what
    : '第一步，只取得確認碼，不會改動任何資料。影響：' + impact.what, impact.lines);
}

/** 這一季現時全部資料的摘要：確認碼發出之後，任何一項有改變就不同。impact.hashLines＝代替 lines 用來比較的內容。 */
function chatDataHash_(state, impact) {
  const has = state.versionNo >= 0;
  const context = has ? chatPlainContext_(state) : null;
  const sheet = has && findChatSuggestionSheet_(state.quarterId, state.versionNo);
  return chatHash_(JSON.stringify([state.quarterId, state.versionNo, impact.what, impact.hashLines || impact.lines, impact.secret || '', getQuarterStage_(state.quarterId),
    has ? [context.gridValues, context.gridTypeValues] : '',
    sheet ? readGridTextFromSheet_(sheet.getName(), state.timezone) : '',
    state.eligibility, state.roleRows, state.exclusionRows, state.unavailable, state.combined, state.choir, state.preAssign, state.weightRows]));
}

function chatConfirmCacheKey_(quarterId, action) { return CHAT_CONFIRM_CACHE_PREFIX + chatHash_(quarterId + '|' + action); }

/** 等候確認的動作；沒有或過了 30 分鐘 ⇒ null。 */
function readChatConfirm_(quarterId, action) {
  const text = CacheService.getScriptCache().get(chatConfirmCacheKey_(quarterId, action));
  const saved = text ? JSON.parse(text) : null;
  return saved && saved.expiresAt > new Date().getTime() ? saved : null;
}

/** 發出確認碼。同一季同一個動作只有最後一個有效。 */
function issueChatConfirm_(quarterId, row) {
  const code = String(1000 + Math.floor(Math.random() * 9000));
  CacheService.getScriptCache().put(chatConfirmCacheKey_(quarterId, row.action), JSON.stringify({ code: code, param: row.param === undefined ? null : row.param,
    dataHash: row.dataHash, expiresAt: new Date().getTime() + CHAT_CONFIRM_SECONDS * 1000 }), CHAT_CONFIRM_SECONDS);
  return code;
}

// ─────────────────────────────────────────────────────────────────────
// 執行
// ─────────────────────────────────────────────────────────────────────

/**
 * 逐行執行第 2 步的動作（在鎖之內，資料及改職事表之後）。
 * @param {string} quarterId 季度 ID
 * @param {Object} plan 核對結果
 * @param {{save: function()}} log 紀錄
 * @param {?{label: string, what: string}} failed 前面失敗的一類
 * @returns {?{label: string, what: string}} 失敗的動作；null＝全部完成
 */
function runChatFlow_(quarterId, plan, log, failed) {
  let stop = failed;
  const todo = plan.rows.filter(function (r) { return r.done === CHAT_LOG_STATUS.RUNNING && !isChatDataRow_(r); });
  const isDelivery = function (r) { return chatDeliveryActions_().indexOf(r.action) !== -1; };
  todo.filter(function (r) { return !isDelivery(r); }).concat(todo.filter(isDelivery)).forEach(function (r) {
    if (stop) {
      r.done = CHAT_LOG_STATUS.STOPPED;
      r.reply = '前面「' + stop.label + '」失敗，所以沒有執行';
      return;
    }
    let res;
    try { res = runChatFlowRow_(quarterId, r); } catch (err) { res = { ok: false, reply: err.message }; }
    r.done = !res.ok ? CHAT_LOG_STATUS.FAILED : (res.same ? CHAT_STATUS_TEXT.SAME : (res.waiting ? CHAT_LOG_STATUS.WAITING : (res.running ? CHAT_LOG_STATUS.PARTIAL : CHAT_LOG_STATUS.DONE)));
    r.reply = chatOneLine_(res.reply);
    r.lines = res.lines || [];
    if (res.before) { r.before = res.before; r.added = res.added; }
    if (res.versionNo !== undefined) r.added = [{ sheet: SHEETS.ROSTER_VERSIONS, key: quarterId + '|' + res.versionNo }];
    if (!res.ok) stop = { label: r.action, what: r.reply };
    log.save();
  });
  if (stop) log.save();
  return stop;
}

/** 一個動作。回傳 {ok, reply, lines, versionNo（新一版）, same（執行時才知道沒有東西要做：寫「不用改」，不可以算作已執行）, waiting（等候確認）, running（已登記，之後分段做）}。 */
function runChatFlowRow_(quarterId, r) {
  const A = CHAT_ACTION;
  if (chatTwoStepActions_().indexOf(r.action) !== -1) {
    if (!r.confirmed) {
      const code = issueChatConfirm_(quarterId, r);
      return { ok: true, waiting: true, lines: r.lines, reply: '仍未執行，甚麼都沒有改動。影響：' + r.what + '。確認碼是 ' + code + '（30 分鐘內有效）。看過影響，確定要做，就用新的一批寫：'
        + r.action + '｜內容=確認碼 ' + code };
    }
    CacheService.getScriptCache().remove(chatConfirmCacheKey_(quarterId, r.action));   // 一個確認碼只可以用一次
    if (r.action === A.DISCARD) return { ok: true, reply: discardSuggestion_(quarterId).message };
    if (r.action === A.START_POINT) return runChatStartPoint_(quarterId, r.param);
    if (r.action === A.RESTORE) return runChatRestore_(quarterId, r.param);
    if (r.action === A.PUBLISH) return runChatPublish_(quarterId);
    if (chatSendModes_()[r.action]) return startChatJob_(quarterId, r, r.jobData, '已確認，開始寄出');
    const res = quarterResetExecute_locked_(quarterId, QUARTER_RESET_CONFIRM_TEXT);
    return res.ok ? { ok: true, reply: '整季重設已經完成，這一季回到未生成初稿' } : { ok: false, reply: '整季重設失敗：' + res.error };
  }
  if (chatDeliveryActions_().indexOf(r.action) !== -1) return startChatJob_(quarterId, r, r.jobData, '已開始');
  if (r.action === A.CHECK) return runChatCheck_(quarterId);
  if (r.action === A.ADJUST) {
    const res = runChatAdjust_(quarterId);
    if (r.ignored) res.reply += '。' + r.ignored;
    return res;
  }
  if (r.action === A.ACCEPT) return runChatAccept_(quarterId, r.acceptCells);
  return runChatSave_(quarterId);
}

function runChatStartPoint_(quarterId, target) {
  const res = useVersionAsStartPoint_locked_(quarterId, target);
  return { ok: true, reply: '已把第 ' + target + ' 版寫入現時的職事表（' + res.cellCount + ' 格'
    + (res.titleCount ? '、每週標題 ' + res.titleCount + ' 週' : '') + '）；要寫「' + CHAT_ACTION.SAVE + '」才成為新一版' };
}

/** 〔檢查我的改動〕的結果寫成文字。 */
function runChatCheck_(quarterId) {
  const c = checkMyChanges_(quarterId);
  if (!c.ok) return { ok: false, reply: c.message };
  const todo = c.unresolved.filter(function (u) { return !u.checked; }).length + c.violations.filter(function (v) { return !v.checked && !v.released; }).length;
  const cells = c.changes.map(function (x) { return '改動｜' + chatFlowCellName_(x) + '｜' + x.fromName + ' → ' + x.toName; });
  return { ok: true, reply: (c.changes.length ? '改了 ' + c.changes.length + ' 格' : '沒有改過任何一格')
      + (c.allClear ? (c.changes.length ? '，' + CHAT_CHECK_CLEAR_TEXT : '，職事表沒有問題') : '；要留意的有 ' + todo + ' 項，未有人的有 ' + c.blanks.length + ' 格'),
    lines: cells.concat(c.violations.map(chatRuleLine_), c.unresolved.map(chatUnknownNameLine_),
      c.blanks.map(function (b) { return '未有人｜' + chatFlowCellName_(b) + (b.note ? '｜' + b.note : ''); }),
      c.combinedWaiting.map(function (b) { return '等候通知｜' + chatFlowCellName_(b) + '｜' + (b.waitText || c.combinedWaitText); })) };
}

/** 〔請系統幫我調整〕：產生建議表，再逐格列出原本、現時、系統建議。 */
function runChatAdjust_(quarterId) {
  const A = CHAT_ACTION;
  const r = apiBuildSuggestion_locked_(quarterId, '', []);
  if (r.needsChoice) {
    return { ok: false, reply: '現有的建議表和職事表都改過，系統不可以代為選擇用哪一張；請先寫' + CHAT_ACCEPT_ALL_TEXT + '或「' + A.DISCARD + '」，或者在幹事介面按〔請系統幫我調整〕選擇' };
  }
  if (r.nothingToDo) return { ok: true, reply: '職事表沒有未儲存的改動，系統亦找不到需要調整的地方，所以沒有建立建議表' };
  if (!r.ok) return { ok: false, reply: r.message };
  const context = buildFineTuneContext_(quarterId, r.versionNo);
  const cells = readChatSuggestionCells_(context) || [];
  const why = {};
  const at = function (x) { return x.serviceDate + '|' + x.postNameTC + '|' + x.slotIndex; };
  r.systemFixes.forEach(function (f) { why[at(f)] = f.reason; });
  r.manualOutcomes.forEach(function (o) { why[at(o)] = o.text; });
  const cellLine = function (label, textOf) { return function (x) { return label + '｜' + chatFlowCellName_(x) + '｜' + chatOneLine_(textOf(x)); }; };
  const system = cells.filter(function (c) { return c.system; }).length;
  return { ok: true, reply: '建議版本已經做好，系統建議改 ' + system + ' 格；正式職事表沒有改動。全部採用就寫' + CHAT_ACCEPT_ALL_TEXT + '，不採用就寫「' + A.DISCARD + '」',
    lines: cells.map(function (c) { return chatSuggestionLine_(context, c, why[at(c)]); }).concat(
      r.remaining.map(cellLine('仍然違反規則', function (v) { return v.personName + '：' + v.reason; })),
      r.undecidedNames.map(chatUnknownNameLine_),
      r.unfillable.map(cellLine('仍然未能安排', function (u) { return u.reason; })),
      r.weightTune.unmet.map(function (t) { return '排表偏好未能做到｜' + chatOneLine_(t); })) };
}

/**
 * 〔接受這個建議版本〕。不接受的格先在建議表改回現時的內容，再交給現有的接受函式。
 * @param {{taken: number, left: {key: string, text: string}[]}} cells 核對時決定的格
 */
function runChatAccept_(quarterId, cells) {
  const versionNo = findLatestVersionNo_(quarterId);
  if (cells.left.length > 0) revertChatSuggestionCells_(quarterId, versionNo, cells);
  const r = apiAcceptSuggestion_locked_(quarterId);
  if (r.nothingToDo) return { ok: true, same: true, reply: r.message };
  if (!r.ok) return { ok: false, reply: r.message };
  return describeChatNewVersion_(quarterId, r, '已接受調整，儲存成第 ' + r.versionNo + ' 版',
    r.publishFailed ? '公開連結未能更新：' + r.publishError : '');
}

function revertChatSuggestionCells_(quarterId, versionNo, cells) {
  const sheet = findChatSuggestionSheet_(quarterId, versionNo);
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  const keyRow = findGridKeyRowByScan_(sheet, lastRow, lastCol);
  const keys = sheet.getRange(keyRow, 1, 1, lastCol).getValues()[0].map(String);
  const rowOfDate = {};
  sheet.getRange(keyRow + 1, 1, lastRow - keyRow, 1).getValues().forEach(function (v, i) { rowOfDate[toDateString_(v[0], timezone)] = keyRow + 1 + i; });
  cells.left.forEach(function (c) {
    const p = c.key.split('|');
    sheet.getRange(rowOfDate[p[0]], keys.indexOf(p[1] + '#' + p[2]) + 1).setValue(sheetSafeText_(c.text));
  });
  // 版本來源會寫「系統改了幾格」：只算接受了的
  const fp = readSuggestionFingerprints_(sheet.getName());
  if (fp && fp.counts) writeSuggestionFingerprints_(sheet, fp.gridFp, fp.suggestionFp, { manual: fp.counts.manual, system: cells.taken });
}

/** 〔儲存〕；公開連結在同一次更新（介面是在背景更新）。 */
function runChatSave_(quarterId) {
  const r = apiSaveAndConfirmExecute_locked_(quarterId, { decisions: [], cellDecisions: [], confirmedRequestRows: [] });
  if (!r.ok) return { ok: false, reply: r.message };
  // 第一百三十一輪批次 MB 組：沒有改動 ⇒「不用改」。介面那一句教人按哪個按鈕，指令的結果用自己的寫法
  if (!r.versionCreated) return { ok: true, same: true, reply: '沒有改動需要儲存，沒有建立新版本；最新仍然是第 ' + findLatestVersionNo_(quarterId) + ' 版' };
  const publish = publishPublicRosterAfterSave_(quarterId);
  return describeChatNewVersion_(quarterId, r, '已儲存成第 ' + r.versionNo + ' 版', publish.ok ? '' : '公開連結未能更新：' + publish.message);
}

/** 新一版：逐格改動，以及和上一版相比有變動的人。 */
function describeChatNewVersion_(quarterId, r, head, publishNote) {
  const labels = readGridCellLabels_();
  const people = [];
  diffVersionAssignments_(quarterId, r.baseVersionNo, r.versionNo).forEach(function (c) {
    [c.fromName, c.toName].forEach(function (n) { if (n && !isChatEmptyCellText_(n, labels) && people.indexOf(n) === -1) people.push(n); });
  });
  return { ok: true, versionNo: r.versionNo, reply: head + '（改動 ' + r.savedChanges.length + ' 格）' + (publishNote ? '；' + publishNote : ''),
    lines: ['和第 ' + r.baseVersionNo + ' 版相比有變動的人｜' + (people.join('、') || '（沒有）')]
      .concat(r.savedChanges.map(function (c) { return '改動｜' + chatFlowCellName_(c) + '｜' + c.fromName + ' → ' + c.toName; })) };
}

/**
 * 第一百二十四輪批次 FC 組：〔貼上指令〕查詢。**只讀。**
 *
 *   查詢這一格可以由誰做：名單上每個人逐個試放，用「改職事表」同一支核對（`judgeChatEdits_()`）。
 *   查詢這個改動可不可以：和「改職事表」的核對完全相同（`evaluateChatRows_()`），但不寫入。
 *   列出資料：和〔複製現況〕同一個來源，可以用姓名、崗位、日期收窄。
 *
 * 查詢在〔核對〕時已經有答案，不用按執行。同一批另有改動 ⇒ 執行完成之後再查一次，答案以執行之後為準。
 */

const CHAT_LIST_KINDS = { RULES: '規則', PEOPLE: '事奉人員名單', UNAVAILABLE: '不能服侍', ROSTER: '現時職事表', LOAD: '每人事奉', PROGRESS: '進度' };

/** 每一種資料可以用甚麼收窄。 */
const CHAT_LIST_FILTERS = { RULES: ['POST'], PEOPLE: ['NAME', 'POST'], UNAVAILABLE: ['NAME', 'POST', 'DATE'],
  ROSTER: ['NAME', 'POST', 'DATE'], LOAD: ['NAME', 'POST', 'DATE'], PROGRESS: [] };

function chatQueryActions_() { return [CHAT_ACTION.WHO, CHAT_ACTION.ASK_EDIT, CHAT_ACTION.LIST]; }

/** 這一行是不是查詢。**純函式。** */
function isChatQueryRow_(row) { return chatQueryActions_().indexOf(row.action) !== -1; }

// ─────────────────────────────────────────────────────────────────────
// 解讀
// ─────────────────────────────────────────────────────────────────────

/** 一行查詢 → 查甚麼。**純函式。** */
function resolveChatQueryRow_(state, out, bad) {
  const F = CHAT_FIELDS;
  const A = CHAT_ACTION;
  const f = out.fields;
  if (out.action === A.ASK_EDIT) return resolveChatEditRow_(state, out, bad);
  if (out.action === A.LIST) return resolveChatListRow_(state, out, bad);
  if (state.versionNo < 0) return bad('這一季未有職事表，要先生成初稿');
  if (String(f[F.NAME] || '').trim()) return bad('這個查詢不用寫姓名；要問某一個人可不可以，請用' + chatTaughtLine_(A.ASK_EDIT, chatPickFields_(f, [F.NAME, F.POST, F.DATE])));
  const posts = resolveChatPosts_(state, f[F.POST], state.posts);
  if (posts.error) return bad(posts.error);
  const dates = resolveChatSundays_(state, f[F.DATE]);
  if (dates.error) return bad(dates.error);
  if (posts.all || posts.postIds.length !== 1 || dates.dates.length !== 1) return bad('每個主日、每個崗位要分開寫一行');
  out.postIds = posts.postIds;
  out.dates = dates.dates;
  return out;
}

/** 只取幾個欄位。**純函式。** */
function chatPickFields_(fields, keys) {
  const out = {};
  keys.forEach(function (k) { out[k] = fields[k]; });
  return out;
}

function resolveChatListRow_(state, out, bad) {
  const F = CHAT_FIELDS;
  const f = out.fields;
  const all = Object.keys(CHAT_LIST_KINDS);
  out.listKind = all.filter(function (k) { return chatKey_(CHAT_LIST_KINDS[k]) === chatKey_(f[F.CONTENT] || ''); })[0] || '';
  if (!out.listKind) {
    return bad((f[F.CONTENT] ? '看不懂「' + f[F.CONTENT] + '」' : '沒有寫要列出甚麼') + '；內容可以寫：' + all.map(function (k) { return CHAT_LIST_KINDS[k]; }).join('、'));
  }
  const allowed = CHAT_LIST_FILTERS[out.listKind];
  const extra = ['NAME', 'POST', 'DATE'].filter(function (k) { return String(f[F[k]] || '').trim() && allowed.indexOf(k) === -1; });
  if (extra.length > 0) return bad('「' + CHAT_LIST_KINDS[out.listKind] + '」不可以用' + extra.map(function (k) { return F[k]; }).join('、') + '收窄');
  if (String(f[F.NAME] || '').trim()) {
    const p = resolveChatPerson_(state, f[F.NAME]);
    if (p.error) return bad(p.error);
    out.personId = p.personId;
    out.nameTC = p.nameTC;
  }
  if (String(f[F.POST] || '').trim()) {
    const posts = resolveChatPosts_(state, f[F.POST], out.listKind === 'PEOPLE' ? state.listPosts : state.posts);
    if (posts.error) return bad(posts.error);
    if (!posts.all) out.postIds = posts.postIds;
  }
  if (String(f[F.DATE] || '').trim()) {
    const dates = resolveChatSundays_(state, f[F.DATE]);
    if (dates.error) return bad(dates.error);
    out.dates = dates.dates;
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────
// 回答
// ─────────────────────────────────────────────────────────────────────

/**
 * 回答全部查詢（以現時的資料）。會就地寫入 status、reason、lines。**只讀。**
 * @param {Object} state 現有資料
 * @param {Object[]} rows 全部行
 */
function answerChatQueries_(state, rows) {
  const A = CHAT_ACTION;
  const open = rows.filter(function (r) { return !r.status && isChatQueryRow_(r); });
  const say = function (r, reason, lines) { r.status = CHAT_STATUS.ANSWER; r.reason = reason; r.lines = (lines || []).map(scrubChatText_); };
  answerChatEditQueries_(state, open.filter(function (r) { return r.action === A.ASK_EDIT; }), say);
  open.filter(function (r) { return r.action === A.WHO; }).forEach(function (r) {
    const w = whoCanDoChatCell_(state, r.dates[0], r.postIds[0], r.fields[CHAT_FIELDS.WAS]);
    if (w.error) { r.status = CHAT_STATUS.BAD; r.reason = w.error; return; }
    say(r, chatCellName_(state, r.dates[0], r.postIds[0]) + '：' + (w.total === 0 ? '名單上沒有人'
      : (w.yes.length + w.tips.length === 0 ? '沒有人可以做' : '可以的有 ' + w.yes.length + ' 人，可以但有提示的有 ' + w.tips.length + ' 人')
        + '（名單上共 ' + w.total + ' 人）'),
      ['可以｜' + (w.yes.join('、') || '（沒有）')]
        .concat(w.tips.map(function (x) { return '可以，但有提示｜' + x.name + '｜' + x.text; }),
          w.already.length ? ['現時已經在這個崗位｜' + w.already.join('、')] : [],
          w.no.map(function (x) { return '不可以｜' + x.name + '｜' + x.text; })));
  });
  open.filter(function (r) { return r.action === A.LIST; }).forEach(function (r) {
    const lines = listChatQueryLines_(state, r);
    const by = [r.nameTC, r.postIds.length ? chatPostNames_(state, r.postIds) : '', r.dates.length ? chatDateNames_(r.dates) : ''].filter(Boolean).join('，');
    say(r, CHAT_LIST_KINDS[r.listKind] + (by ? '（只限' + by + '）' : '') + '：' + (lines.length ? lines.length + ' 項' : '沒有資料')
      + (r.listKind === 'RULES' && r.postIds.length ? '。只列出寫明這個崗位的規則，其他規則照樣適用' : ''), lines);
  });
}

/** 「查詢這個改動可不可以」：換成「改職事表」的行交給同一支核對。同一批的幾行一起計算，和真的改動時相同。 */
function answerChatEditQueries_(state, rows, say) {
  if (rows.length === 0) return;
  const S = CHAT_STATUS;
  const trial = rows.map(function (r) { return Object.assign({}, r, { action: CHAT_ACTION.EDIT, asked: r }); });
  evaluateChatRows_(state, trial).rows.forEach(function (t) {
    const head = t.status === S.READY ? ((t.tips || []).length ? '可以，但有提示：' : '可以：') : (t.status === S.SAME ? '' : '不可以：');
    say(t.asked, head + t.reason + (t.status === S.CONFLICT ? '。要比較幾個人選，請用' + chatTaughtLine_(CHAT_ACTION.WHO, chatPickFields_(t.fields, [CHAT_FIELDS.POST, CHAT_FIELDS.DATE])) : ''));
  });
}

/**
 * 名單上的每個人放在這一格，可不可以。**只讀。**
 * @param {Object} state 現有資料
 * @param {string} date 主日
 * @param {string} postId 崗位
 * @param {string=} was 幾個位置的崗位：換走哪一位（不寫＝第一個空位）
 * @returns {{total: number, yes: string[], tips: Object[], no: Object[], already: string[], error: string}}
 */
function whoCanDoChatCell_(state, date, postId, was) {
  const out = { total: 0, yes: [], tips: [], no: [], already: [], error: '' };
  const context = chatPlainContext_(state);
  const ids = (context.eligibility.byPost[postId] || []).filter(function (id, i, all) { return state.nameIndex[id] && all.indexOf(id) === i; });
  out.total = ids.length;
  const fields = {};
  fields[CHAT_FIELDS.WAS] = was || '';
  ids.forEach(function (id) {
    const name = state.nameIndex[id];
    const text = chatCellTextOf_(state, id);
    if (!text) { out.no.push({ name: name, text: '有多於一位同名的人，職事表的名字分辨不到是哪一位' }); return; }
    const row = { key: id, batch: '', no: 0, fields: fields, dates: [date], postIds: [postId], personId: id, nameTC: name, cellText: text, freeText: '', clear: false };
    const sim = { refused: {}, verdict: {} };
    sim.refuse = function (r, status, reason) { if (!sim.refused[r.key]) sim.refused[r.key] = reason; };
    sim.say = function (r, same) { sim.verdict[r.key] = { same: same, reason: '' }; };
    judgeChatEdits_(state, [row], context, sim);
    if (sim.refused[id]) {
      if (!row.cellKey) { out.error = out.error || sim.refused[id]; return; }   // 和人選無關，例如沒有空位而未寫明換走誰
      out.no.push({ name: name, text: sim.refused[id].replace(CHAT_HARD_RULE_PREFIX_TEXT, '').replace('。' + CHAT_USE_UI_FOR_RULE_TEXT, '') });
      return;
    }
    if (sim.verdict[id].same) { out.already.push(name); return; }
    const tips = row.tips.filter(function (t, i, all) { return t !== CHAT_OFFICIAL_SENT_TIP_TEXT && all.indexOf(t) === i; });
    if (tips.length > 0) out.tips.push({ name: name, text: tips.join('；') });
    else out.yes.push(name);
  });
  return out;
}

/** 「列出資料」的內容。**只讀。** */
function listChatQueryLines_(state, r) {
  const hasPost = function (id) { return r.postIds.length === 0 || r.postIds.indexOf(id) !== -1; };
  const hasDate = function (d) { return r.dates.length === 0 || r.dates.indexOf(d) !== -1; };
  if (r.listKind === 'RULES') {
    const names = state.posts.filter(function (p) { return r.postIds.indexOf(p.postId) !== -1; }).map(function (p) { return p.postNameTC; });
    return listChatRuleLines_(state.timezone).filter(function (l) { return names.length === 0 || names.some(function (n) { return l.indexOf(n) !== -1; }); });
  }
  if (r.listKind === 'PEOPLE') {
    if (!r.personId) return listChatListLines_(state, hasPost);
    // 一個人：他的名字在哪些崗位（包括因為堂委、執事身分而有資格的崗位）
    const by = simulateChatRows_(state, []).after.eligibleByPost;
    return state.listPosts.filter(function (p) { return hasPost(p.postId) && (by[p.postId] || state.eligibility.byPost[p.postId] || []).indexOf(r.personId) !== -1; })
      .map(function (p) { return '名單｜' + p.postNameTC + '｜' + r.nameTC; });
  }
  if (r.listKind === 'UNAVAILABLE') {
    return listChatUnavailableLines_(state, function (personId, date, postIds) {
      return (!r.personId || personId === r.personId) && hasDate(date) && (!postIds || postIds.some(hasPost));
    });
  }
  const cells = readChatRosterCells_(state);
  if (r.listKind === 'PROGRESS') return listChatStatusLines_(state, cells);
  const wanted = cells.filter(function (c) { return hasDate(c.serviceDate) && hasPost(c.postId) && (!r.personId || c.personId === r.personId); });
  if (r.listKind === 'LOAD') return listChatPersonLines_(state, wanted);
  if (state.versionNo < 0) return ['未生成'];
  return listChatRosterLines_(Object.assign({}, state, {
    dates: state.dates.filter(function (d) { return hasDate(d) && (!r.personId || wanted.some(function (c) { return c.serviceDate === d; })); }),
    posts: state.posts.filter(function (p) { return hasPost(p.postId) && (!r.personId || wanted.some(function (c) { return c.postId === p.postId; })); })
  }), r.personId ? wanted : cells, !!r.personId);
}

/** 【候補】系統應該安排而現時留空的格（定義和〔檢查我的改動〕相同），以及每一格可以由誰做。 */
function listChatStandbyLines_(state) {
  if (state.versionNo < 0) return ['未生成'];
  const context = chatPlainContext_(state);
  const st = chatRosterStateOf_(context, {});
  const count = {};
  listGenuineBlankCells_(st.resolved.state, st.context).forEach(function (c) {
    const key = c.serviceDate + '|' + c.postId;
    count[key] = (count[key] || 0) + 1;
  });
  return Object.keys(count).sort().map(function (key) {
    const date = key.split('|')[0];
    const postId = key.split('|')[1];
    const w = whoCanDoChatCell_(state, date, postId, CHAT_EMPTY_CELL_WORDS[0]);
    return date + '｜' + chatPostNames_(state, [postId]).slice(1, -1) + (count[key] > 1 ? '（欠 ' + count[key] + ' 位）' : '')
      + (w.yes.length + w.tips.length === 0 ? '｜沒有人可以做' : (w.yes.length ? '｜可以：' + w.yes.join('、') : '')
        + (w.tips.length ? '｜可以，但有提示：' + w.tips.map(function (x) { return x.name + '（' + x.text + '）'; }).join('、') : ''));
  });
}

/** 執行完成之後，以最新資料再回答同一批的查詢。查不到不影響已經完成的指令。 */
function answerChatQueriesAgain_(quarterId, plan) {
  const asked = plan.rows.filter(function (r) { return r.status === CHAT_STATUS.ANSWER; });
  if (asked.length === 0) return;
  beginSheetReadMemo_();
  try {
    const state = readChatState_(quarterId);
    const again = asked.map(function (r) { return resolveChatRow_(state, { batch: r.batch, no: r.no, action: r.action, fields: r.fields, error: '' }); });
    answerChatQueries_(state, again);
    asked.forEach(function (r, i) { r.reply = '執行之後｜' + again[i].reason; r.lines = again[i].lines || []; });
  } catch (err) {
    asked.forEach(function (r) { r.reply = '執行之後未能再查：' + chatOneLine_(err.message); r.lines = []; });
  } finally {
    endSheetReadMemo_();
  }
}

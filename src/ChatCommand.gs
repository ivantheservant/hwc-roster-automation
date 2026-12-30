/**
 * 第一百二十三輪批次 EA 組：〔貼上指令〕第二步——逐行核對。**只讀。**
 *
 * ⚠️ AI 說「已核對」不算數。姓名、崗位、日期、矛盾、有沒有權限範圍以外的動作，全部由這裏核對；
 * 配不到或配到多於一個就是不合格，不可以代為選擇，也不可以把日期猜成最接近的主日。
 *
 * ── 不另寫一套規則 ────────────────────────────────────────────────
 * 核對用的是介面儲存時的同一批函式：`planBatchRows_()`（身分、暫時不做）、`checkUnavailableGridChanges_()`／
 * `planUnavailableGridWrites_()`（不能服侍）、`checkPreAssignCells_()`／`buildPreAssignBlockedOf_()`（預先安排）、
 * `checkPersonPostWeightChanges_()`／`planPersonPostWeightWrites_()`（排表偏好）、`computeStaffingCheck_()`（人手）。
 *
 * ── 做法 ──────────────────────────────────────────────────────────
 *   1. `readChatState_()` 一次過讀現有資料；之後全部是計算。
 *   2. `resolveChatRow_()` 把一行文字變成「誰、哪些崗位、哪些日子」。
 *   3. `simulateChatRows_()` 假設餘下的行都執行，計算之後的資料，並找出不合格及有矛盾的行。
 *   4. `evaluateChatRows_()` 剔除那些行，重做第 3 步，直至沒有新的問題（剔除一行可能令另一行不再成立，
 *      例如「加入名單」不合格，靠它才有資格的「預先安排」就不可以執行）。
 */

const CHAT_STATUS = { READY: 'READY', SAME: 'SAME', BAD: 'BAD', CONFLICT: 'CONFLICT', ANSWER: 'ANSWER' };
const CHAT_STATUS_TEXT = { READY: '可以執行', SAME: '不用改', BAD: '不合格', CONFLICT: '有矛盾', ANSWER: '查詢結果' };

const CHAT_ALL_POSTS_TEXT = '全部';
/** 表示清除一項設定的內容。 */
const CHAT_CLEAR_WORDS = ['清除', '取消', '不是', '否', '留空'];

/**
 * 核對需要的全部現有資料。**只讀；讀表快取由呼叫端開關。**
 * @param {string} quarterId 季度 ID
 * @returns {Object}
 */
function readChatState_(quarterId) {
  const timezone = getConfig_(CONFIG_KEYS.SYS_TIMEZONE, DEFAULTS.TIMEZONE);
  const quarter = findQuarter_(quarterId);
  const N = COLUMNS.NAME_MAPPING;
  const aliases = readNameAliasPairs_();
  const specialByDate = buildSpecialSundayByDate_(readSpecialSundays_(quarterId), timezone);
  const combined = {};
  readCombinedServices_(quarterId, timezone).forEach(function (c) { combined[c.serviceDate] = c; });
  const choir = {};
  readChoirSinging_(quarterId, timezone).forEach(function (c) { choir[c.serviceDate] = c.singing; });
  const optionalRows = function (sheetName, idColumn) {
    try { return indexSheetRowsById_(sheetName, idColumn); } catch (err) { return {}; }   // 未建立＝沒有資料
  };
  const optionalList = function (fn) { try { return fn(); } catch (err) { return []; } };
  return {
    quarterId: quarterId,
    timezone: timezone,
    start: quarter ? toDateString_(quarter[COLUMNS.QUARTERS.START_DATE], timezone) : '',
    end: quarter ? toDateString_(quarter[COLUMNS.QUARTERS.END_DATE], timezone) : '',
    dates: readServiceDatesNormalized_(quarterId, timezone).map(function (d) { return d.serviceDate; }).sort(),
    people: readPeople_().map(function (row) {
      const id = String(row[N.PERSON_ID] || '').trim();
      return { personId: id, nameTC: String(row[N.NAME_TC] || '').trim() || id, nameEN: String(row[N.NAME_EN] || '').trim(),
        aliases: aliases.filter(function (a) { return a.personId === id; }).map(function (a) { return a.alias; }) };
    }).filter(function (p) { return p.personId; }),
    honorifics: readNameHonorificSuffixes_(),
    nameIndex: buildPersonNameIndex_(),
    posts: readPostsNormalized_(),
    listPosts: readPostsNormalized_({ includeGroups: true }),
    preAssignPosts: readPreAssignPosts_(),
    eligibility: readEligibility_(),
    roleSpec: roleBatchSpec_(timezone),
    roleRows: optionalRows(SHEETS.ROLES, COLUMNS.ROLES.ROLE_ASSIGNMENT_ID),
    exclusionSpec: exclusionBatchSpec_(timezone),
    exclusionRows: optionalRows(SHEETS.PERSON_POST_EXCLUSIONS, COLUMNS.PERSON_POST_EXCLUSIONS.EXCLUSION_ID),
    unavailable: optionalList(function () { return readUnavailableRowsForGrid_(timezone).records; }),
    specialByDate: specialByDate,
    combinedKinds: readCombinedServiceKinds_(),
    combined: combined,
    choir: choir,
    preAssign: readPreAssignments_(quarterId, timezone),
    weightRows: optionalList(function () { return readPersonPostWeightRows_(timezone); }),
    weightScope: resolveWeightQuarterScope_(quarterId, timezone),
    staffing: buildStaffingContext_(quarterId),
    versionNo: findLatestVersionNo_(quarterId),
    filled: findLatestVersionNo_(quarterId) >= 0 ? buildPreQuarterChecklistInputs_(quarterId).filledByDatePost : {},
    executed: indexChatLogBatches_(readChatLog_(quarterId))
  };
}

// ─────────────────────────────────────────────────────────────────────
// 姓名、崗位、日期
// ─────────────────────────────────────────────────────────────────────

/** 顯示一個人：中文名，有英文名就加在括號內（同名時才分得出）。**純函式。** */
function chatPersonLabel_(p) {
  return p.nameTC + (p.nameEN ? '（' + p.nameEN + '）' : (p.aliases.length ? '（又名 ' + p.aliases[0] + '）' : ''));
}

/**
 * 姓名配對：中文名、英文名、別名完全相同才算；尊稱（弟兄、姊妹等）照現有設定略去再試一次。**純函式。**
 * @param {Object} state `readChatState_()` 的結果
 * @param {string} text 指令寫的姓名
 * @returns {{personId: string, nameTC: string, error: string, unknown: boolean}} unknown＝名單上沒有這個名字（不是同名、不是身分）
 */
function resolveChatPerson_(state, text) {
  const none = function (error) { return { personId: '', nameTC: '', error: error, unknown: false }; };
  if (!String(text || '').trim()) return none('沒有寫姓名');
  if (resolveEligibilityRoleLabel_(text)) return none('「' + text + '」是身分，不是一個人；要逐個寫出姓名');
  const hitsOf = function (name) {
    const key = chatKey_(name);
    return state.people.filter(function (p) {
      return [p.nameTC, p.nameEN].concat(p.aliases).some(function (x) { return x && chatKey_(x) === key; });
    });
  };
  let hits = hitsOf(text);
  if (hits.length === 0) {
    const bare = stripNameHonorific_(text, state.honorifics);
    if (bare) hits = hitsOf(bare.base);
  }
  if (hits.length === 1) return { personId: hits[0].personId, nameTC: hits[0].nameTC, error: '' };
  if (hits.length > 1) {
    return none('「' + text + '」有 ' + hits.length + ' 個人：' + hits.map(chatPersonLabel_).join('、') + '；請寫英文名或別名');
  }
  const near = suggestChatPeople_(state.people, text);
  return Object.assign(none('人員名單上找不到「' + text + '」' + (near.length ? '；是不是：' + near.map(chatPersonLabel_).join('、') : '')), { unknown: true });
}

/** 找不到時列出可能的人（最多五個）：一個包含另一個、有兩個以上相同的字、兩字名有一字相同，或英文名相差一兩個字母。只供參考，不代為選擇。**純函式。** */
function suggestChatPeople_(people, text) {
  const key = chatKey_(text);
  const latinOnly = /^[ -~]*$/.test(key);
  const score = function (name) {
    const k = chatKey_(name);
    if (!k || !key) return 0;
    if (k.indexOf(key) !== -1 || key.indexOf(k) !== -1) return 10;
    // 第一百二十八輪：英文名相差一兩個字母（整個名字，或其中一個字）
    if (latinOnly) {
      if (!/^[ -~]+$/.test(k)) return 0;
      const limit = key.length <= 3 ? 1 : 2;
      const whole = chatEditDistance_(key, k);
      if (whole <= limit) return 9 - whole;
      const words = normalizeIdInput_(name).toLowerCase().split(/\s+/).filter(function (w) { return w.length >= 4; });
      return key.length >= 4 && words.some(function (w) { return chatEditDistance_(key, w) <= limit; }) ? 5 : 0;
    }
    const same = key.split('').filter(function (ch, i, all) { return all.indexOf(ch) === i && k.indexOf(ch) !== -1; }).length;
    if (same >= 2) return same;
    // 第一百二十八輪：兩個字的名字錯一個字 ⇒ 同樣兩個字、有一字相同的人（名相同的排在姓相同之前）
    if (key.length !== 2 || k.length !== 2 || same !== 1) return 0;
    return key[1] === k[1] ? 1.5 : (key[0] === k[0] ? 1.2 : 1);
  };
  return people.map(function (p) {
    return { p: p, s: Math.max.apply(null, [p.nameTC, p.nameEN].concat(p.aliases).map(score)) };
  }).filter(function (x) { return x.s > 0; }).sort(function (a, b) { return b.s - a.s; }).slice(0, 5).map(function (x) { return x.p; });
}

/**
 * 崗位配對：只認崗位中文名；「全部」＝全部職事表崗位（不包括詩班等名單組別）。**純函式。**
 * @param {Object} state 現有資料
 * @param {string} text 指令寫的崗位；幾個崗位用「、」分開
 * @param {Object[]} allowed 這個動作可以用的崗位
 * @returns {{all: boolean, postIds: string[], error: string}}
 */
function resolveChatPosts_(state, text, allowed) {
  const out = { all: false, postIds: [], error: '' };
  if (!String(text || '').trim()) { out.error = '沒有寫崗位'; return out; }
  const byName = function (name) {
    return allowed.filter(function (p) { return chatKey_(p.postNameTC) === chatKey_(name); });
  };
  const whole = byName(text);
  const names = whole.length === 1 ? [text] : String(text).split(/[、，,]/).filter(function (x) { return x.trim() !== ''; });
  names.forEach(function (name) {
    if (chatKey_(name) === CHAT_ALL_POSTS_TEXT || chatKey_(name) === '全部崗位') {
      out.all = true;
      state.posts.forEach(function (p) { if (out.postIds.indexOf(p.postId) === -1) out.postIds.push(p.postId); });
      return;
    }
    const hits = byName(name);
    const plain = hits.length === 0 ? byName(name.trim().replace(/[\s（(]*[0-9０-９]+[\s）)]*$/, '')) : [];
    if (plain.length === 1) {
      out.error = out.error || '「' + name.trim() + '」請改寫為「' + plain[0].postNameTC + '」，不用寫第幾位；改職事表時，用「原本」分辨是哪一位';
      return;
    }
    if (hits.length !== 1) {
      out.error = out.error || (hits.length === 0 ? '沒有「' + name.trim() + '」這個崗位，或者這個動作不可以用於這個崗位'
        : '有 ' + hits.length + ' 個崗位都叫「' + name.trim() + '」') + '；可以用的崗位：' + allowed.map(function (p) { return p.postNameTC; }).join('、');
      return;
    }
    if (out.postIds.indexOf(hits[0].postId) === -1) out.postIds.push(hits[0].postId);
  });
  return out;
}

/**
 * 日期項目 → 這一季的主日。**純函式。**
 * @param {Object} state 現有資料
 * @param {string} text 日期
 * @returns {{dates: string[], error: string}}
 */
function resolveChatSundays_(state, text) {
  if (!String(text || '').trim()) return { dates: [], error: '沒有寫日期' };
  const parsed = parseChatDates_(text, state.timezone);
  const out = { dates: [], error: parsed.error };
  parsed.spans.forEach(function (s) {
    if (out.error) return;
    if (s.open) { out.error = '這個動作要寫明主日，不可以寫「起」'; return; }
    if (s.single) {
      if (state.dates.indexOf(s.from) === -1) out.error = chatNotSundayText_(state, s.from);
      else out.dates.push(s.from);
      return;
    }
    const inside = state.dates.filter(function (d) { return d >= s.from && d <= s.to; });
    if (inside.length === 0) { out.error = s.from + ' 至 ' + s.to + ' 之內沒有這一季的主日'; return; }
    // 跨出這一季：其他季度的主日不會寫入，靜靜略過就會漏了
    if ((s.from < state.start && dateRangeHasSunday_(s.from, shiftDateString_(state.start, -1)))
      || (s.to > state.end && dateRangeHasSunday_(shiftDateString_(state.end, 1), s.to))) {
      out.error = s.from + ' 至 ' + s.to + ' 包括其他季度的主日；請分開每一季寫（這一季是 ' + state.start + ' 至 ' + state.end + '）';
      return;
    }
    out.dates = out.dates.concat(inside);
  });
  out.dates = out.dates.filter(function (d, i, all) { return all.indexOf(d) === i; }).sort();
  if (!out.error && out.dates.length === 0) out.error = '沒有寫日期';
  return out;
}

/** 不是這一季主日的原因。不建議最接近的主日。**純函式。** */
function chatNotSundayText_(state, date) {
  if (date < state.start || date > state.end) return date + ' 不在這一季之內（' + state.start + ' 至 ' + state.end + '）';
  return date + (isSundayDate_(date) ? ' 不在這一季的主日名單上' : ' 不是主日');
}

/**
 * 生效期（身分、暫時不做）：一段日子，或「某日起」。**純函式。**
 * 只寫一日：加入時是生效日（之後一直生效），解除時是最後一日。
 * @returns {{from: string, to: string, error: string}}
 */
function resolveChatPeriod_(state, text) {
  if (!String(text || '').trim()) return { from: '', to: '', error: '沒有寫日期' };
  const parsed = parseChatDates_(text, state.timezone);
  const bad = function (error) { return { from: '', to: '', error: error }; };
  if (parsed.error) return bad(parsed.error);
  if (parsed.spans.length !== 1) return bad('這個動作只可以寫一段日期');
  const s = parsed.spans[0];
  const to = s.single || s.open ? '' : s.to;
  if (!to && (s.from < state.start || s.from > state.end)) {
    return bad(s.from + ' 不在這一季之內（' + state.start + ' 至 ' + state.end + '）');
  }
  if (!state.dates.some(function (d) { return d >= s.from && (!to || d <= to); })) {
    return bad('這段日期之內沒有這一季的主日');
  }
  return { from: s.from, to: to, error: '' };
}

/** 崗位編號 → 「主席」「讀經」。**純函式。** */
function chatPostNames_(state, postIds) {
  return postIds.map(function (id) {
    const p = state.listPosts.filter(function (x) { return x.postId === id; })[0];
    return '「' + (p ? p.postNameTC : id) + '」';
  }).join('');
}

/** 主日 → 「2 月 3 日、2 月 10 日」。**純函式。** */
function chatDateNames_(dates) { return dates.map(sameDayHumanDate_).join('、'); }

/** 生效期的寫法。**純函式。** */
function chatPeriodText_(from, to) {
  return (from ? '由 ' + from : '一直以來') + (to ? '至 ' + to : '起，沒有結束日');
}

// ─────────────────────────────────────────────────────────────────────
// 逐行解讀
// ─────────────────────────────────────────────────────────────────────

/** 內容是否表示清除。**純函式。** */
function isChatClearWord_(text) { return CHAT_CLEAR_WORDS.indexOf(chatKey_(text)) !== -1; }

/**
 * 排表偏好的寫法（多一次、少兩次、一般、固定約 2 次……）→ 介面的選項。數目字寫法不同也認得。**純函式。**
 * @returns {?{adjust: number, targetCount: (number|undefined), label: string}}
 */
function resolveChatWeight_(text) {
  const plain = function (s) {
    return chatKey_(s).replace(/一般\(預設\)|照一般排|正常/, '一般').replace(/一(?=次)/, '1').replace(/[兩二](?=次)/, '2').replace(/三(?=次)/, '3').replace('約', '');
  };
  const want = plain(text);
  return PERSON_POST_WEIGHT_CHOICES.filter(function (c) { return plain(c.label) === want; })[0] || null;
}

/**
 * 一行指令 → 誰、哪些崗位、哪些日子、改成甚麼。**純函式。**不合格 ⇒ `status`＝BAD，`reason` 寫明原因。
 * @param {Object} state 現有資料
 * @param {Object} row `parseChatRow_()` 的結果，加 batch（批次編號）
 * @returns {Object}
 */
function resolveChatRow_(state, row) {
  const F = CHAT_FIELDS;
  const A = CHAT_ACTION;
  const f = row.fields;
  const out = { key: row.batch + '#' + row.no, batch: row.batch, no: row.no, action: row.action, fields: f,
    personId: '', nameTC: '', postIds: [], allPosts: false, dates: [], from: '', to: '', content: '', status: '', reason: '' };
  const bad = function (reason) { out.status = CHAT_STATUS.BAD; out.reason = reason; return out; };
  const known = Object.keys(A).map(function (k) { return A[k]; });
  if (known.indexOf(row.action) === -1) {
    const lower = row.action.toLowerCase();
    if (CHAT_FORBIDDEN_ACTION_WORDS.some(function (w) { return lower.indexOf(w) !== -1; })) return bad(CHAT_FORBIDDEN_ACTION_TEXT);
    return bad(CHAT_UNSUPPORTED_ACTION_TEXT);
  }
  if (row.error) return bad(row.error);
  if (row.action === A.GENERATE) return out;
  if (row.action === A.EDIT) return resolveChatEditRow_(state, out, bad);
  if (isChatQueryRow_(row)) return resolveChatQueryRow_(state, out, bad);
  if (!isChatDataRow_(row)) return resolveChatFlowRow_(state, out, bad);

  const needsPerson = row.action !== A.CHOIR && row.action !== A.COMBINED
    && !(row.action === A.PREASSIGN && !f[F.NAME] && isChatClearWord_(f[F.CONTENT]));
  if (needsPerson) {
    const p = resolveChatPerson_(state, f[F.NAME]);
    if (p.error) return bad(p.error);
    out.personId = p.personId;
    out.nameTC = p.nameTC;
  }
  if (row.action === A.CHOIR || row.action === A.COMBINED) {
    const s = resolveChatSundays_(state, f[F.DATE]);
    if (s.error) return bad(s.error);
    out.dates = s.dates;
    return row.action === A.CHOIR ? resolveChatChoir_(out, f[F.CONTENT], bad) : resolveChatCombined_(state, out, f[F.CONTENT], bad);
  }
  if (row.action === A.ROLE_ADD || row.action === A.ROLE_LIFT) {
    out.content = resolveEligibilityRoleLabel_(f[F.CONTENT] || f[F.POST] || '');
    if (!out.content) return bad('沒有寫明是哪一個身分；內容要寫「堂委」或「執事」');
  } else {
    const posts = resolveChatPosts_(state, f[F.POST], row.action === A.LIST_ADD || row.action === A.LIST_REMOVE ? state.listPosts
      : (row.action === A.PREASSIGN ? state.preAssignPosts : (row.action === A.WEIGHT
        ? state.posts.filter(function (p) { return p.autoGenerate; }) : state.posts)));
    if (posts.error) return bad(posts.error);
    out.postIds = posts.postIds;
    out.allPosts = posts.all;
  }
  if (row.action === A.LIST_ADD || row.action === A.LIST_REMOVE) return out;
  if (row.action === A.WEIGHT) {
    if (out.allPosts) return bad('排表偏好要寫明是哪一個崗位');
    const w = resolveChatWeight_(f[F.CONTENT]);
    if (!w) {
      return bad('看不懂「' + (f[F.CONTENT] || '（沒有內容）') + '」；內容可以寫：'
        + PERSON_POST_WEIGHT_CHOICES.map(function (c) { return c.label; }).join('、'));
    }
    out.content = w;
    return out;
  }
  if (row.action === A.UNAV_ADD || row.action === A.UNAV_CANCEL || row.action === A.PREASSIGN) {
    const s = resolveChatSundays_(state, f[F.DATE]);
    if (s.error) return bad(s.error);
    out.dates = s.dates;
    if (row.action === A.PREASSIGN && (s.dates.length !== 1 || out.postIds.length !== 1 || out.allPosts)) {
      return bad('預先安排要每個主日、每個崗位分開寫一行');
    }
    return out;
  }
  const period = resolveChatPeriod_(state, f[F.DATE]);
  if (period.error) return bad(period.error);
  out.from = period.from;
  out.to = period.to;
  return out;
}

function resolveChatChoir_(out, content, bad) {
  const yes = !content || ['是', '有', '獻詩', '詩班獻詩'].indexOf(chatKey_(content)) !== -1;
  if (!yes && !isChatClearWord_(content)) return bad('看不懂「' + content + '」；詩班獻詩不用寫內容，取消就寫「內容=取消」');
  out.content = { singing: yes };
  return out;
}

function resolveChatCombined_(state, out, content, bad) {
  if (isChatClearWord_(content)) { out.content = { kind: '', name: '', label: '' }; return out; }
  const text = String(content || '合堂').trim();
  const m = /^([^:：]*)[:：]?([\s\S]*)$/.exec(text);
  const kind = state.combinedKinds.filter(function (k) { return chatKey_(k.label) === chatKey_(m[1]); })[0];
  if (!kind) {
    return bad('沒有「' + m[1].trim() + '」這個種類；內容可以寫：' + state.combinedKinds.map(function (k) { return k.label; }).join('、')
      + '（後面可以加「：名稱」），取消就寫「取消」');
  }
  const name = m[2].trim();
  out.content = { kind: kind.code, name: name, label: kind.label + (name ? '：' + name : '') };
  return out;
}

// ─────────────────────────────────────────────────────────────────────
// 核對
// ─────────────────────────────────────────────────────────────────────

/**
 * 核對全部行，直至沒有新的問題。**純函式。**
 * @param {Object} state 現有資料
 * @param {Object[]} rows `resolveChatRow_()` 的結果（會就地寫入 status、reason）
 * @returns {{rows: Object[], payload: Object, after: Object}} payload＝交給各個儲存函式的內容
 */
function evaluateChatRows_(state, rows) {
  let sim = null;
  for (;;) {
    const live = rows.filter(function (r) { return !r.status && isChatDataRow_(r); });
    sim = simulateChatRows_(state, live);
    const refused = Object.keys(sim.refused);
    if (refused.length === 0) break;
    rows.forEach(function (r) {
      if (!sim.refused[r.key]) return;
      r.status = sim.refused[r.key].status;
      r.reason = sim.refused[r.key].reason;
    });
  }
  rows.forEach(function (r) {
    if (r.status || !isChatDataRow_(r)) return;
    const v = sim.verdict[r.key];
    r.status = v.same ? CHAT_STATUS.SAME : CHAT_STATUS.READY;
    r.reason = (v.same ? '已經是這樣，不用改：' : '') + v.reason;
  });
  return { rows: rows, payload: sim.payload, after: sim.after };
}

/**
 * 假設這些行全部執行：計算要寫甚麼、之後的資料，以及哪些行不可以執行。**純函式。**
 * @param {Object} state 現有資料
 * @param {Object[]} rows 仍然有機會執行的行
 * @returns {{payload: Object, after: Object, verdict: Object, refused: Object}}
 */
function simulateChatRows_(state, rows) {
  const sim = { state: state, payload: {}, after: {}, verdict: {}, refused: {} };
  const A = CHAT_ACTION;
  const pick = function (actions) { return rows.filter(function (r) { return actions.indexOf(r.action) !== -1; }); };
  sim.refuse = function (row, status, reason) { if (!sim.refused[row.key]) sim.refused[row.key] = { status: status, reason: reason }; };
  sim.say = function (row, same, reason) { sim.verdict[row.key] = { same: same, reason: reason }; };
  simulateChatList_(sim, pick([A.LIST_ADD, A.LIST_REMOVE]));
  simulateChatRoles_(sim, pick([A.ROLE_ADD, A.ROLE_LIFT]));
  simulateChatExclusions_(sim, pick([A.EXCL_ADD, A.EXCL_LIFT]));
  simulateChatUnavailable_(sim, pick([A.UNAV_ADD, A.UNAV_CANCEL]));
  simulateChatDates_(sim, pick([A.CHOIR]), pick([A.COMBINED]));
  // 名單及身分之後的合資格的人（「堂委」「執事」按身分展開），預先安排和排表偏好都用
  const roles = sim.after.roleValues.filter(function (v) { return v.active; });
  sim.after.roles = roles.map(function (v) {
    return { personId: v.personId, roleCode: v.roleCode, effectiveFrom: v.effectiveFrom, effectiveTo: v.effectiveTo };
  });
  sim.after.eligibleByPost = expandRoleContext_(sim.after.eligibility, state.posts, sim.after.roles).eligibleByPost;
  simulateChatPreAssign_(sim, pick([A.PREASSIGN]), pick([A.UNAV_ADD]));
  simulateChatWeights_(sim, pick([A.WEIGHT]));
  simulateChatRoster_(sim, pick([A.EDIT]));
  return sim;
}

/** 行與行之間的稱呼。同一批只寫行號，不同批加批次編號。**純函式。** */
function chatRowRef_(row, other) {
  return (row.batch === other.batch ? '' : other.batch + ' ') + '第 ' + other.no + ' 行';
}

/** 幾行互相矛盾：每一行都不執行，並寫明和哪一行矛盾。 */
function refuseChatTogether_(sim, rows, what) {
  rows.forEach(function (r) {
    const others = rows.filter(function (x) { return x !== r; }).map(function (x) { return chatRowRef_(r, x); });
    sim.refuse(r, CHAT_STATUS.CONFLICT, '和' + others.join('、') + '矛盾：' + what);
  });
}

/** 名單加入／移除。 */
function simulateChatList_(sim, rows) {
  const state = sim.state;
  const by = {};
  rows.forEach(function (r) {
    r.postIds.forEach(function (postId) {
      const k = r.personId + '|' + postId;
      (by[k] = by[k] || []).push(r);
    });
  });
  const isOn = function (personId, postId) { return ((state.eligibility.byPost || {})[postId] || []).indexOf(personId) !== -1; };
  Object.keys(by).forEach(function (k) {
    const adds = by[k].filter(function (r) { return r.action === CHAT_ACTION.LIST_ADD; });
    if (adds.length > 0 && adds.length < by[k].length) {
      refuseChatTogether_(sim, by[k], '同一個人同一個崗位，一行加入名單，一行移除');
    }
  });
  const changes = [];
  const done = {};
  rows.forEach(function (r) {
    const want = r.action === CHAT_ACTION.LIST_ADD;
    const todo = r.postIds.filter(function (postId) {
      const k = r.personId + '|' + postId;
      if (isOn(r.personId, postId) === want || done[k]) return false;
      done[k] = true;
      changes.push({ personId: r.personId, postId: postId, eligible: want });
      return true;
    });
    if (todo.length === 0) {
      sim.say(r, true, r.nameTC + (want ? '已經在' + chatPostNames_(state, r.postIds) + '的名單上' : '本來不在'
        + (r.allPosts ? '任何崗位' : chatPostNames_(state, r.postIds)) + '的名單上'));
    } else {
      sim.say(r, false, want ? '把' + r.nameTC + '加入' + chatPostNames_(state, todo) + '名單' : '把' + r.nameTC + '由' + chatPostNames_(state, todo) + '名單移除');
    }
  });
  const after = JSON.parse(JSON.stringify(state.eligibility));
  changes.forEach(function (c) {
    const list = (after.byPost[c.postId] || []).filter(function (id) { return id !== c.personId; });
    if (c.eligible) list.push(c.personId);
    after.byPost[c.postId] = list;
    // 移除＝那一行 Eligible 及 Active 都變 FALSE，讀取時整行略過，所以不是「明確不可以做」
    if (after.explicitlyExcluded[c.postId]) delete after.explicitlyExcluded[c.postId][c.personId];
  });
  sim.after.eligibility = after;
  // 次序和〔儲存並套用名單〕一樣（崗位名稱、姓名），新增的行才會和介面儲存的完全相同
  const orderOf = function (c) { return chatPostNames_(state, [c.postId]) + '|' + (state.nameIndex[c.personId] || ''); };
  sim.payload.list = changes.sort(function (a, b) { return orderOf(a) < orderOf(b) ? -1 : (orderOf(a) > orderOf(b) ? 1 : 0); });
}

/** 身分、暫時不做共用：把 `planBatchRows_()` 的結果變成儲存之後的全部行。 */
function applyChatBatchPlan_(state, spec, rowsById, payload) {
  const plan = planBatchRows_(spec, payload, rowsById, state.nameIndex, state.timezone);
  const keys = Object.keys(spec.fields);
  const values = {};
  Object.keys(rowsById).forEach(function (id) {
    const v = { id: id, personId: String(rowsById[id].record[spec.personColumn] || '').trim() };
    keys.forEach(function (k) { v[k] = readBatchValue_(spec.fields[k], rowsById[id].record[spec.fields[k].column], state.timezone); });
    values[id] = v;
  });
  plan.updates.forEach(function (u) { values[u.id] = Object.assign({ id: u.id }, u.values); });
  return { plan: plan, values: Object.keys(values).map(function (id) { return values[id]; }).concat(plan.adds.map(function (a) { return a.values; })) };
}

/** 現有而有效的行（身分或暫時不做）。 */
function chatLiveBatchRows_(state, spec, rowsById) {
  return applyChatBatchPlan_(state, spec, rowsById, { adds: [], updates: [] }).values.filter(function (v) { return v.active && v.personId; });
}

/** 已有的一段是否包含想要的一段。**純函式。** */
function chatPeriodCovers_(have, from, to) {
  return (!have.effectiveFrom || have.effectiveFrom <= from) && (!have.effectiveTo || (to !== '' && have.effectiveTo >= to));
}

/**
 * 解除（填結束日）：由現有的行找出要改哪些。**純函式。**
 * @returns {{updates: Object[], unchanged: boolean, notYet: string}} updates 是 `planBatchRows_()` 的格式；
 *   notYet＝全部都未開始，最早的生效日（不可以說成「已經結束」）
 */
function planChatLift_(row, matches) {
  const open = matches.filter(function (v) { return !v.effectiveTo || v.effectiveTo > row.from; });
  const todo = open.filter(function (v) { return !v.effectiveFrom || v.effectiveFrom <= row.from; });
  return { unchanged: open.length === 0, notYet: todo.length === 0 && open.length > 0 ? open.map(function (v) { return v.effectiveFrom; }).sort()[0] : '',
    updates: todo.map(function (v) {
    return { key: row.key, id: v.id, was: { effectiveTo: v.effectiveTo }, now: { effectiveTo: row.from } };
  }) };
}

/** 身分加入／解除。 */
function simulateChatRoles_(sim, rows) {
  const state = sim.state;
  const live = chatLiveBatchRows_(state, state.roleSpec, state.roleRows);
  const payload = { adds: [], updates: [] };
  const label = function (r) { return ROLE_LABELS_TC[r.content] || r.content; };
  refuseChatAddAndLift_(sim, rows, CHAT_ACTION.ROLE_ADD, function (r) { return [r.personId + '|' + r.content]; }, '同一個人同一個身分，一行加入，一行解除');
  const taken = {};
  rows.forEach(function (r) {
    const mine = live.filter(function (v) { return v.personId === r.personId && v.roleCode === r.content; });
    if (r.action === CHAT_ACTION.ROLE_ADD) {
      const have = mine.filter(function (v) { return chatPeriodCovers_(v, r.from, r.to); })[0];
      const k = [r.personId, r.content, r.from, r.to].join('|');
      if (have || taken[k]) { sim.say(r, true, r.nameTC + '在這段日子已經是' + label(r)); return; }
      taken[k] = true;
      payload.adds.push({ key: r.key, personId: r.personId, roleCode: r.content, effectiveFrom: r.from, effectiveTo: r.to, notes: '' });
      sim.say(r, false, '加入' + r.nameTC + '的' + label(r) + '身分，' + chatPeriodText_(r.from, r.to));
      return;
    }
    if (r.to) { sim.refuse(r, CHAT_STATUS.BAD, '解除身分只寫最後一日，不用寫一段日期'); return; }
    if (mine.length === 0) { sim.refuse(r, CHAT_STATUS.BAD, r.nameTC + '現時沒有' + label(r) + '身分'); return; }
    const lift = planChatLift_(r, mine);
    if (lift.notYet) { sim.refuse(r, CHAT_STATUS.BAD, r.nameTC + '的' + label(r) + '身分由 ' + lift.notYet + ' 才開始，不可以在 ' + r.from + ' 結束'); return; }
    const first = taken[r.personId + r.content];
    if (first && first.from !== r.from) { refuseChatTogether_(sim, [r, first], '同一個人同一個身分，解除的日期不同'); return; }
    if (lift.unchanged || first) { sim.say(r, true, r.nameTC + '的' + label(r) + '身分在 ' + r.from + ' 或之前已經結束'); return; }
    taken[r.personId + r.content] = r;
    payload.updates = payload.updates.concat(lift.updates);
    sim.say(r, false, r.nameTC + '的' + label(r) + '身分做到 ' + r.from + ' 為止（當日仍然是' + label(r) + '）');
  });
  const done = applyChatBatchPlan_(state, state.roleSpec, state.roleRows, payload);
  refuseChatBatchBad_(sim, rows, done.plan.bad);
  sim.after.roleValues = done.values.filter(function (v) { return v.personId; });
  sim.payload.roles = payload;
}

/** `planBatchRows_()` 認為不合格的行。 */
function refuseChatBatchBad_(sim, rows, bad) {
  bad.forEach(function (b) {
    const row = rows.filter(function (r) { return r.key === b.key; })[0];
    if (row) sim.refuse(row, CHAT_STATUS.BAD, b.name.replace(/　/g, '') + '：' + b.what.replace(/。$/, ''));
  });
}

/** 同一項目一行加入、一行解除 ⇒ 互相矛盾。 */
function refuseChatAddAndLift_(sim, rows, addAction, keysOf, what) {
  const by = {};
  rows.forEach(function (r) { keysOf(r).forEach(function (k) { (by[k] = by[k] || []).push(r); }); });
  Object.keys(by).forEach(function (k) {
    const adds = by[k].filter(function (r) { return r.action === addAction; }).length;
    if (adds > 0 && adds < by[k].length) refuseChatTogether_(sim, by[k], what);
  });
}

/** 暫時不做加入／解除。 */
function simulateChatExclusions_(sim, rows) {
  const state = sim.state;
  const live = chatLiveBatchRows_(state, state.exclusionSpec, state.exclusionRows);
  const payload = { adds: [], updates: [] };
  refuseChatAddAndLift_(sim, rows, CHAT_ACTION.EXCL_ADD, function (r) {
    return r.postIds.map(function (id) { return r.personId + '|' + id; });
  }, '同一個人同一個崗位，一行加入暫時不做，一行解除');
  const taken = {};
  rows.forEach(function (r) {
    const mine = live.filter(function (v) { return v.personId === r.personId && r.postIds.indexOf(v.postId) !== -1; });
    const names = r.allPosts ? '全部崗位' : chatPostNames_(state, r.postIds);
    if (r.action === CHAT_ACTION.EXCL_ADD) {
      const reason = String(r.fields[CHAT_FIELDS.CONTENT] || r.fields[CHAT_FIELDS.SOURCE_TEXT] || '').trim();
      const todo = r.postIds.filter(function (id) {
        const k = [r.personId, id, r.from, r.to].join('|');
        if (taken[k] || mine.some(function (v) { return v.postId === id && chatPeriodCovers_(v, r.from, r.to); })) return false;
        taken[k] = true;
        return true;
      });
      if (todo.length === 0) { sim.say(r, true, r.nameTC + '在這段日子已經登記了暫時不做' + names); return; }
      payload.adds.push({ key: r.key, personId: r.personId, postIds: todo, reason: reason, effectiveFrom: r.from, effectiveTo: r.to, notes: '' });
      sim.say(r, false, r.nameTC + '暫時不做' + (todo.length === state.posts.length ? '全部崗位' : chatPostNames_(state, todo)) + '，' + chatPeriodText_(r.from, r.to));
      return;
    }
    if (r.to) { sim.refuse(r, CHAT_STATUS.BAD, '解除限制只寫解除日，不用寫一段日期'); return; }
    const other = mine.map(function (v) { return taken[v.id]; }).filter(function (x) { return x && x.from !== r.from; })[0];
    if (other) { refuseChatTogether_(sim, [r, other], '同一個人同一個崗位，解除的日期不同'); return; }
    const lift = planChatLift_(r, mine.filter(function (v) { return !taken[v.id]; }));
    if (lift.notYet) { sim.refuse(r, CHAT_STATUS.BAD, r.nameTC + '的限制由 ' + lift.notYet + ' 才開始，不可以在 ' + r.from + ' 解除'); return; }
    if (lift.unchanged) { sim.say(r, true, r.nameTC + '在 ' + r.from + ' 之後沒有暫時不做' + names + '的限制'); return; }
    lift.updates.forEach(function (u) { taken[u.id] = r; });
    payload.updates = payload.updates.concat(lift.updates);
    sim.say(r, false, '解除' + r.nameTC + '暫時不做' + chatPostNames_(state, mine.map(function (v) { return v.postId; })
      .filter(function (id, i, all) { return all.indexOf(id) === i; })) + '的限制，解除日 ' + r.from + '（當日仍然不排，翌日起可以再排）');
  });
  const done = applyChatBatchPlan_(state, state.exclusionSpec, state.exclusionRows, payload);
  refuseChatBatchBad_(sim, rows, done.plan.bad);
  sim.after.exclusions = done.values.filter(function (v) { return v.active && v.personId && v.postId; });
  sim.payload.exclusions = payload;
}

/** 不能服侍加入／取消。 */
function simulateChatUnavailable_(sim, rows) {
  const state = sim.state;
  const cells = buildUnavailableGridCells_(state.dates, state.unavailable);
  const posts = buildUnavailableGridPosts_(state.dates, state.unavailable);
  const isAdd = function (r) { return r.action === CHAT_ACTION.UNAV_ADD; };
  const overlap = function (a, b) {
    return a.allPosts || b.allPosts || a.postIds.some(function (id) { return b.postIds.indexOf(id) !== -1; });
  };
  const target = {};
  const by = {};
  rows.forEach(function (r) {
    r.dates.forEach(function (d) { const k = r.personId + '|' + d; (by[k] = by[k] || []).push(r); });
  });
  const changedBy = {};
  Object.keys(by).forEach(function (k) {
    const personId = k.split('|')[0];
    const date = k.split('|')[1];
    const here = by[k];
    here.forEach(function (r) {
      const against = here.filter(function (x) { return isAdd(x) !== isAdd(r) && overlap(x, r); });
      if (against.length > 0) refuseChatTogether_(sim, [r].concat(against), '同一個人 ' + sameDayHumanDate_(date) + '，一行加入不能服侍，一行取消');
    });
    const state0 = (cells[personId] || {})[date] || '';
    const now = { all: state0 === 'ALL', postIds: (((posts[personId] || {})[date]) || []).slice() };
    here.filter(function (r) { return !isAdd(r); }).concat(here.filter(isAdd)).forEach(function (r) {
      const before = JSON.stringify([now.all, now.postIds.slice().sort()]);
      if (isAdd(r)) {
        if (r.allPosts) { now.all = true; now.postIds = []; }
        else if (!now.all) r.postIds.forEach(function (id) { if (now.postIds.indexOf(id) === -1) now.postIds.push(id); });
      } else if (r.allPosts) {
        now.all = false; now.postIds = [];
      } else if (now.all) {
        sim.refuse(r, CHAT_STATUS.BAD, r.nameTC + ' ' + sameDayHumanDate_(date) + '是全部崗位都不能服侍，不可以只取消一個崗位；請先取消全部，再加入仍然不能做的崗位');
      } else {
        now.postIds = now.postIds.filter(function (id) { return r.postIds.indexOf(id) === -1; });
      }
      if (JSON.stringify([now.all, now.postIds.slice().sort()]) !== before) (changedBy[r.key] = changedBy[r.key] || []).push(date);
    });
    const want = now.all ? { all: true, postIds: [] } : (now.postIds.length > 0 ? { all: false, postIds: now.postIds } : null);
    if (!unavailableCellIs_(state0, (posts[personId] || {})[date], want)) (target[personId] = target[personId] || {})[date] = want;
  });
  rows.forEach(function (r) {
    const names = r.allPosts ? '全部崗位' : chatPostNames_(state, r.postIds);
    const todo = changedBy[r.key];
    const skipped = r.dates.length - (todo ? todo.length : 0);
    if (!todo) {
      sim.say(r, true, r.nameTC + ' ' + chatDateNames_(r.dates) + (isAdd(r) ? '已經登記了不能服侍' : '本來沒有登記不能服侍' + (r.allPosts ? '' : '（' + names + '）')));
    } else {
      sim.say(r, false, r.nameTC + ' ' + chatDateNames_(todo.sort()) + (isAdd(r) ? '不能服侍（' + names + '）' : '取消不能服侍（' + names + '）')
        + (skipped > 0 ? '；另外 ' + skipped + ' 個主日已經是這樣' : ''));
    }
  });
  const changes = Object.keys(target).map(function (personId) {
    const c = { personId: personId, add: [], remove: [], posts: [] };
    Object.keys(target[personId]).sort().forEach(function (d) {
      const t = target[personId][d];
      if (!t) c.remove.push(d);
      else if (t.all) c.add.push(d);
      else c.posts.push({ date: d, postIds: t.postIds });
    });
    return c;
  });
  checkUnavailableGridChanges_(state.dates, changes, state.nameIndex, state.posts.map(function (p) { return p.postId; })).forEach(function (b) {
    rows.filter(function (r) { return r.personId === b.personId && (!b.date || r.dates.indexOf(b.date) !== -1); }).forEach(function (r) {
      sim.refuse(r, CHAT_STATUS.BAD, b.what);
    });
  });
  const cancelled = [];
  const added = [];
  planUnavailableGridWrites_(state.dates, state.unavailable, changes).people.forEach(function (one) {
    one.cancel.forEach(function (rec) { cancelled.push(rec); });
    one.addRows.forEach(function (s) {
      added.push({ personId: one.personId, dateFrom: s.from, dateTo: s.to, appliesTo: s.appliesTo, postIds: s.postIds });
    });
  });
  sim.after.unavailable = state.unavailable.filter(function (rec) { return cancelled.indexOf(rec) === -1; }).concat(added).map(function (rec) {
    return { personId: rec.personId, dateFrom: rec.dateFrom, dateTo: rec.dateTo || rec.dateFrom,
      appliesTo: String(rec.appliesTo || UNAVAILABLE_VALUES.APPLIES_TO_ALL).toUpperCase(), postIds: splitList_(rec.postIds) };
  });
  sim.payload.unavailable = changes;
}

/** 詩班獻詩、合堂主日：每個主日只可以有一個結果。 */
function simulateChatDates_(sim, choirRows, combinedRows) {
  const state = sim.state;
  const oneEach = function (rows, sameOf, what) {
    const by = {};
    rows.forEach(function (r) { r.dates.forEach(function (d) { (by[d] = by[d] || []).push(r); }); });
    Object.keys(by).forEach(function (d) {
      if (by[d].some(function (r) { return sameOf(r) !== sameOf(by[d][0]); })) refuseChatTogether_(sim, by[d], sameDayHumanDate_(d) + what);
    });
  };
  oneEach(choirRows, function (r) { return String(r.content.singing); }, '，一行是詩班獻詩，一行取消');
  oneEach(combinedRows, function (r) { return r.content.kind + '|' + r.content.name; }, '的合堂設定不同');
  const choir = {};
  choirRows.forEach(function (r) {
    const todo = r.dates.filter(function (d) { return !!state.choir[d] !== r.content.singing && choir[d] === undefined; });
    todo.forEach(function (d) { choir[d] = r.content.singing; });
    if (todo.length === 0) sim.say(r, true, chatDateNames_(r.dates) + (r.content.singing ? '已經是詩班獻詩' : '本來不是詩班獻詩'));
    else sim.say(r, false, chatDateNames_(todo) + (r.content.singing ? '詩班獻詩' : '取消詩班獻詩'));
  });
  sim.payload.choir = Object.keys(choir).sort().map(function (d) { return { serviceDate: d, singing: choir[d] }; });

  const combined = {};
  combinedRows.forEach(function (r) {
    const todo = r.dates.filter(function (d) {
      const was = state.combined[d] || { kind: '', name: '' };
      return (was.kind !== r.content.kind || was.name !== r.content.name) && combined[d] === undefined;
    });
    todo.forEach(function (d) { combined[d] = { serviceDate: d, kind: r.content.kind, name: r.content.name }; });
    if (todo.length === 0) { sim.say(r, true, chatDateNames_(r.dates) + (r.content.kind ? '已經是' + r.content.label : '本來不是合堂主日')); return; }
    const was = todo.filter(function (d) { return state.combined[d] && state.combined[d].kind; });
    const pre = Object.keys(state.preAssign).filter(function (k) { return todo.indexOf(state.preAssign[k].serviceDate) !== -1; });
    sim.say(r, false, chatDateNames_(todo) + (r.content.kind ? '設為' + r.content.label : '改為不是合堂主日')
      + (r.content.kind && was.length ? '（原本是' + describeCombinedService_(state.combined[was[0]]) + '）' : '')
      + (r.content.kind && pre.length ? '；當日已有預先安排，設為合堂之後不會使用' : ''));
  });
  sim.payload.combined = Object.keys(combined).sort().map(function (d) { return combined[d]; });
  const kinds = {};
  state.dates.forEach(function (d) { kinds[d] = combined[d] ? combined[d].kind : ((state.combined[d] || {}).kind || ''); });
  sim.after.combinedByDate = kinds;
  sim.after.choir = choir;
}

/** 預先安排，以及和「不能服侍」的矛盾。 */
function simulateChatPreAssign_(sim, rows, unavailableRows) {
  const state = sim.state;
  const blockedOf = buildPreAssignBlockedOf_(sim.after.combinedByDate, state.specialByDate);
  const active = {};
  state.people.forEach(function (p) { active[p.personId] = true; });
  const after = {};
  Object.keys(state.preAssign).forEach(function (k) { after[k] = state.preAssign[k]; });
  const nameOf = function (c) { return c.personId ? (state.nameIndex[c.personId] || '') : c.freeText; };
  const wanted = [];
  const byCell = {};
  rows.forEach(function (r) {
    const k = r.dates[0] + '|' + r.postIds[0];
    (byCell[k] = byCell[k] || []).push(r);
  });
  Object.keys(byCell).forEach(function (k) {
    const date = k.split('|')[0];
    const postId = k.split('|')[1];
    const post = state.preAssignPosts.filter(function (p) { return p.postId === postId; })[0];
    const cellName = sameDayHumanDate_(date) + chatPostNames_(state, [postId]);
    const slots = post.slotCount || 1;
    const people = byCell[k].map(function (r) { return r.personId; }).filter(function (id, i, all) { return all.indexOf(id) === i; });
    if (people.length > slots) {
      refuseChatTogether_(sim, byCell[k], cellName + (people.indexOf('') !== -1 ? '，一行安排，一行清除' : '安排了不同的人'));
      return;
    }
    const current = [];
    for (let slot = 1; slot <= slots; slot++) current.push(state.preAssign[cellKey_(date, postId, slot)] || null);
    const used = {};
    byCell[k].forEach(function (r) {
      if (!r.personId) {
        const had = current.filter(function (c) { return c; });
        if (had.length === 0) { sim.say(r, true, cellName + '本來沒有預先安排'); return; }
        had.forEach(function (c) { wanted.push({ row: r, cell: { serviceDate: date, postId: postId, slotIndex: c.slotIndex, personId: '', freeText: '' } }); });
        sim.say(r, false, '清除' + cellName + '的預先安排（原本是' + had.map(nameOf).join('、') + '）');
        return;
      }
      const at = current.map(function (c) { return !!c && c.personId === r.personId; }).indexOf(true);
      if (at !== -1 || used[r.personId]) { used[r.personId] = true; used[at] = true; sim.say(r, true, cellName + '已經安排了' + r.nameTC); return; }
      const free = current.map(function (c, i) { return !c && !used[i]; }).indexOf(true);
      let slot = free;
      if (free === -1) {
        slot = slots === 1 ? 0 : -1;
        if (slot === -1) { sim.refuse(r, CHAT_STATUS.BAD, cellName + '已經有 ' + slots + ' 個人（' + current.map(nameOf).join('、') + '），請先寫明清除'); return; }
      }
      used[slot] = true;
      used[r.personId] = true;
      wanted.push({ row: r, cell: { serviceDate: date, postId: postId, slotIndex: slot + 1, personId: r.personId, freeText: '' } });
      sim.say(r, false, current[slot] ? cellName + '會由' + nameOf(current[slot]) + '改為' + r.nameTC : '安排' + r.nameTC + '在 ' + cellName);
      if ((sim.after.eligibleByPost[postId] || []).indexOf(r.personId) === -1 || !active[r.personId]) {
        sim.refuse(r, CHAT_STATUS.BAD, r.nameTC + '不在' + chatPostNames_(state, [postId]) + '的名單上；請先加入名單');
      }
    });
  });
  // 合堂主日、不設的崗位：和〔預先安排領詩、司琴〕儲存時同一支核對
  const known = { postIds: state.preAssignPosts.map(function (p) { return p.postId; }), dates: state.dates, people: state.nameIndex, blockedOf: blockedOf };
  rows.forEach(function (r) {
    if (!r.personId) return;
    const probe = { serviceDate: r.dates[0], postId: r.postIds[0], slotIndex: 1, personId: r.personId, freeText: '' };
    if (checkPreAssignCells_([probe], known).bad.length === 0) return;
    sim.refuse(r, CHAT_STATUS.BAD, sameDayHumanDate_(r.dates[0])
      + (blockedOf(r.dates[0], r.postIds[0]) === '合堂' ? '是合堂主日，由合堂安排，不可以預先安排' : '不設' + chatPostNames_(state, r.postIds)));
  });
  wanted.forEach(function (w) {
    const k = cellKey_(w.cell.serviceDate, w.cell.postId, w.cell.slotIndex);
    if (w.cell.personId) after[k] = w.cell; else delete after[k];
  });
  refuseChatUnavailableClash_(sim, rows, unavailableRows, after, blockedOf);
  sim.after.preAssign = after;
  sim.after.blockedOf = blockedOf;
  sim.payload.preAssign = wanted.map(function (w) { return w.cell; });
}

/**
 * 同一人同一日，既不能服侍（涉及那個崗位），又預先安排。
 * 兩行都是新的 ⇒ 兩行都不執行；只有一行是新的 ⇒ 不執行新的那一行，並寫明現有的是甚麼。
 */
function refuseChatUnavailableClash_(sim, rows, unavailableRows, after, blockedOf) {
  const state = sim.state;
  const was = state.unavailable.map(function (rec) {
    return { personId: rec.personId, dateFrom: rec.dateFrom, dateTo: rec.dateTo || rec.dateFrom,
      appliesTo: String(rec.appliesTo || UNAVAILABLE_VALUES.APPLIES_TO_ALL).toUpperCase(), postIds: splitList_(rec.postIds) };
  });
  Object.keys(after).forEach(function (k) {
    const c = after[k];
    if (!c.personId || blockedOf(c.serviceDate, c.postId)) return;
    if (!isPersonUnavailable_(c.personId, c.serviceDate, c.postId, sim.after.unavailable)) return;
    const what = (state.nameIndex[c.personId] || '') + ' ' + sameDayHumanDate_(c.serviceDate);
    const postName = chatPostNames_(state, [c.postId]);
    const old = state.preAssign[k];
    const already = !!old && old.personId === c.personId;
    const assignRows = already ? [] : rows.filter(function (r) {
      return r.personId === c.personId && r.dates[0] === c.serviceDate && r.postIds[0] === c.postId;
    });
    const wasUnavailable = isPersonUnavailable_(c.personId, c.serviceDate, c.postId, was);
    const offRows = wasUnavailable ? [] : unavailableRows.filter(function (r) {
      return r.personId === c.personId && r.dates.indexOf(c.serviceDate) !== -1 && (r.allPosts || r.postIds.indexOf(c.postId) !== -1);
    });
    if (assignRows.length > 0 && offRows.length > 0) {
      refuseChatTogether_(sim, assignRows.concat(offRows), what + '不能服侍，又預先安排了' + postName);
      return;
    }
    assignRows.forEach(function (r) {
      sim.refuse(r, CHAT_STATUS.CONFLICT, '現有資料：' + what + '已經登記了不能服侍，所以不可以安排' + postName);
    });
    offRows.forEach(function (r) {
      sim.refuse(r, CHAT_STATUS.CONFLICT, '現有資料：' + what + '已經預先安排了' + postName + '；要先改預先安排');
    });
  });
}

/** 排表偏好（只限這一季，和介面的預設相同）。 */
function simulateChatWeights_(sim, rows) {
  const state = sim.state;
  sim.payload.weights = [];
  if (rows.length === 0) return;
  const by = {};
  rows.forEach(function (r) { r.postIds.forEach(function (id) { const k = r.personId + '|' + id; (by[k] = by[k] || []).push(r); }); });
  Object.keys(by).forEach(function (k) {
    if (by[k].some(function (r) { return r.content.label !== by[k][0].content.label; })) refuseChatTogether_(sim, by[k], '同一個人同一個崗位的偏好不同');
  });
  const done = {};
  rows.forEach(function (r) {
    if (!state.weightScope) { sim.refuse(r, CHAT_STATUS.BAD, '找不到這一季的開始和結束日期'); return; }
    const reason = String(r.fields[CHAT_FIELDS.SOURCE_TEXT] || '').trim();
    const list = r.postIds.map(function (postId) {
      return { personId: r.personId, postId: postId, adjust: r.content.adjust, targetCount: r.content.targetCount, reason: reason };
    });
    const refused = checkPersonPostWeightChanges_(list);
    if (refused) { sim.refuse(r, CHAT_STATUS.BAD, reason ? refused.what.replace(/。$/, '') : '沒有寫原文；排表偏好一定要有原因'); return; }
    const off = r.postIds.filter(function (id) { return (sim.after.eligibleByPost[id] || []).indexOf(r.personId) === -1; });
    if (off.length > 0) { sim.refuse(r, CHAT_STATUS.BAD, r.nameTC + '不在' + chatPostNames_(state, off) + '的名單上；請先加入名單'); return; }
    const todo = list.filter(function (c) {
      const k = c.personId + '|' + c.postId;
      if (done[k] || planPersonPostWeightWrites_([c], state.weightRows, state.weightScope, false).skipped > 0) return false;
      done[k] = true;
      return true;
    });
    sim.payload.weights = sim.payload.weights.concat(todo);
    const label = r.content.label.replace('（預設）', '');
    if (todo.length === 0) sim.say(r, true, r.nameTC + chatPostNames_(state, r.postIds) + '的偏好已經是「' + label + '」');
    else sim.say(r, false, r.nameTC + chatPostNames_(state, todo.map(function (c) { return c.postId; })) + '的偏好設為「' + label + '」（只限這一季）');
  });
}

// ─────────────────────────────────────────────────────────────────────
// 仍然欠甚麼
// ─────────────────────────────────────────────────────────────────────

/**
 * 假設執行之後，這一季仍然欠甚麼（AI 漏寫一兩項時，靠這裏發現）。**純函式。**
 * @param {Object} state 現有資料
 * @param {Object} after `evaluateChatRows_()` 的 after
 * @returns {string[]}
 */
function listChatMissing_(state, after) {
  const out = [];
  state.preAssignPosts.forEach(function (p) {
    const dates = state.dates.filter(function (d) {
      if (after.blockedOf(d, p.postId)) return false;
      if (after.filled[d + '|' + p.postId]) return false;
      return !Object.keys(after.preAssign).some(function (k) {
        return after.preAssign[k].serviceDate === d && after.preAssign[k].postId === p.postId;
      });
    });
    if (dates.length > 0) out.push('仍未有' + p.postNameTC + '：' + chatDateNames_(dates));
  });
  computeStaffingCheck_(buildChatStaffingAfter_(state, after)).posts.forEach(function (p) { out.push('人手不足：' + p.text); });
  return out;
}

/** 執行之後的人手檢查資料：沿用 `buildStaffingContext_()`，只換上有改動的部分。**純函式。** */
function buildChatStaffingAfter_(state, after) {
  const eligibility = Object.assign({}, after.eligibility, { byPost: after.eligibleByPost });
  const sameDayIds = state.staffing.sameDayExclusivePostIds || [];
  const cells = Object.keys(after.preAssign).map(function (k) { return after.preAssign[k]; })
    .filter(function (c) { return c.personId && sameDayIds.indexOf(c.postId) !== -1; });
  const kept = (state.staffing.sameDayFixed || []).filter(function (f) {
    return state.versionNo >= 0 && !cells.some(function (c) { return c.serviceDate === f.serviceDate && c.postId === f.postId; });
  });
  return Object.assign({}, state.staffing, {
    eligibility: eligibility,
    roles: after.roles,
    personPostExclusions: after.exclusions,
    unavailable: after.unavailable,
    sameDayFixed: kept.concat(cells.map(function (c) { return { serviceDate: c.serviceDate, postId: c.postId, personId: c.personId }; }))
  });
}

// ─────────────────────────────────────────────────────────────────────
// 整段文字
// ─────────────────────────────────────────────────────────────────────

/**
 * 整段貼上的文字 → 核對結果。**純函式。**
 * @param {Object} state `readChatState_()` 的結果
 * @param {string|Object[]} text 使用者貼上的文字；或者已經抽取的批次（自動收件用，會被改寫）
 * @returns {{batches: Object[], rows: Object[], missing: string[], payload: Object, generate: ?Object, after: Object}}
 */
function planChatCommands_(state, text) {
  const batches = typeof text === 'string' ? extractChatBatches_(text) : text;
  const rows = [];
  batches.forEach(function (b) {
    if (!b.error && b.quarterId !== String(state.quarterId).toUpperCase()) {
      b.error = '季度不同：指令寫的是 ' + b.quarterId + '，介面現時選擇的是 ' + state.quarterId + '；請先在頁頂選擇正確的季度，或者請 AI 改正';
    } else if (b.error) {
      b.error += '。' + CHAT_COPY_AGAIN_TEXT;
    }
    if (b.error) return;
    // 重複貼上：同一季同一批次編號已經執行過，不可以再做一次
    const done = (state.executed || {})[b.id];
    b.hash = chatBatchHash_(b);
    if (done && done.hash !== b.hash) {
      b.error = '批次編號 ' + b.id + ' 在這一季已經用過，而內容不同；請 AI 用新的批次編號，再貼一次';
      return;
    }
    if (done) { b.repeated = done; return; }
    b.rows.forEach(function (r) { rows.push(resolveChatRow_(state, Object.assign({ batch: b.id }, r))); });
  });
  const generate = rows.filter(function (r) { return r.action === CHAT_ACTION.GENERATE; });
  const others = batches.reduce(function (n, b) { return n + (b.error || !b.repeated ? b.rows.length : 0); }, 0);
  generate.forEach(function (r) {
    if (r.status) return;
    if (others > 1) { r.status = CHAT_STATUS.BAD; r.reason = '生成初稿要自己一批、分開貼上；請先執行其他指令，完成之後再貼這一批'; return; }
    if (state.versionNo >= 0) { r.status = CHAT_STATUS.BAD; r.reason = '這一季已經有第 ' + state.versionNo + ' 版，不可以再生成'; return; }
    r.status = CHAT_STATUS.READY;
    r.reason = '生成 ' + state.quarterId + ' 的初稿';
  });
  const done = evaluateChatRows_(state, rows);
  planChatFlow_(state, rows, done, batches, others);
  answerChatQueries_(state, rows);
  // 第一百二十八輪：姓名和原文不符的提示，以及〔改用「某某」〕的名字
  rows.forEach(function (r) {
    const typed = r.fields[CHAT_FIELDS.NAME] || '';
    if (r.status === CHAT_STATUS.READY || r.status === CHAT_STATUS.SAME) {
      r.hint = chatSourceHint_(state.people, r.nameTC, r.fields[CHAT_FIELDS.WAS], r.fields[CHAT_FIELDS.SOURCE_TEXT]);
    } else if (r.status === CHAT_STATUS.BAD && typed && r.reason.indexOf('找不到「' + typed + '」；是不是：') !== -1) {
      r.suggest = suggestChatPeople_(state.people, typed).map(function (p) { return chatSuggestName_(state, p); }).filter(Boolean);
    }
  });
  if (rows.some(function (r) { return r.status === CHAT_STATUS.READY; })) {
    rows.filter(function (r) { return r.status === CHAT_STATUS.ANSWER; }).forEach(function (r) { r.reason += '（以現時的資料計算；執行其他指令之後會再查一次）'; });
  }
  return { commandText: typeof text === 'string' ? extractChatCommandText_(text) : '', batches: batches, rows: rows, missing: listChatMissing_(state, done.after), payload: done.payload, after: done.after,
    generate: generate.filter(function (r) { return r.status === CHAT_STATUS.READY; })[0] || null };
}
